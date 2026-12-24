// File-backed LangGraph checkpoint saver for persistent run resume support.

import fs from 'fs';
import path from 'path';
import type { RunnableConfig } from '@langchain/core/runnables';
import {
  BaseCheckpointSaver,
  Checkpoint,
  CheckpointListOptions,
  CheckpointMetadata,
  CheckpointTuple,
  CheckpointPendingWrite,
  PendingWrite,
} from '@langchain/langgraph-checkpoint';

interface StoredCheckpoint {
  checkpoint: [string, string];
  metadata: [string, string];
  parentCheckpointId?: string;
}

interface FileCheckpointData {
  checkpoints: Record<string, StoredCheckpoint>;
  writes: Record<string, Array<[string, string, [string, string]]>>;
}

function encodeTyped(value: [string, Uint8Array]): [string, string] {
  return [value[0], Buffer.from(value[1]).toString('base64')];
}

function decodeTyped(value: [string, string]): [string, Uint8Array] {
  return [value[0], new Uint8Array(Buffer.from(value[1], 'base64'))];
}

export class FileCheckpointSaver extends BaseCheckpointSaver {
  private readonly filePath: string;
  private data: FileCheckpointData;

  constructor(filePath: string) {
    super();
    this.filePath = filePath;
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    this.data = fs.existsSync(filePath)
      ? JSON.parse(fs.readFileSync(filePath, 'utf-8')) as FileCheckpointData
      : { checkpoints: {}, writes: {} };
  }

  private save(): void {
    fs.writeFileSync(this.filePath, JSON.stringify(this.data, null, 2), 'utf-8');
  }

  private key(threadId: string, checkpointNs: string, checkpointId: string): string {
    return JSON.stringify([threadId, checkpointNs, checkpointId]);
  }

  async getTuple(config: RunnableConfig): Promise<CheckpointTuple | undefined> {
    const threadId = config.configurable?.thread_id as string;
    const checkpointNs = config.configurable?.checkpoint_ns ?? '';
    const requestedId = config.configurable?.checkpoint_id as string | undefined;
    if (!threadId) return undefined;

    const candidates = Object.entries(this.data.checkpoints)
      .filter(([key]) => {
        const parsed = JSON.parse(key) as [string, string, string];
        return parsed[0] === threadId && parsed[1] === checkpointNs &&
          (!requestedId || parsed[2] === requestedId);
      })
      .sort((a, b) => b[0].localeCompare(a[0]));
    if (candidates.length === 0) return undefined;

    const [key, stored] = candidates[0];
    const parsedKey = JSON.parse(key) as [string, string, string];
    const checkpointId = parsedKey[2];
    const checkpoint = await this.serde.loadsTyped(...decodeTyped(stored.checkpoint));
    const metadata = await this.serde.loadsTyped(...decodeTyped(stored.metadata));
    const writes = await Promise.all(
      (this.data.writes[this.key(threadId, checkpointNs, checkpointId)] ?? [])
        .map(async ([taskId, channel, value]) => [
          taskId,
          channel,
          await this.serde.loadsTyped(...decodeTyped(value)),
        ] as CheckpointPendingWrite)
    );

    return {
      config: {
        configurable: {
          thread_id: threadId,
          checkpoint_ns: checkpointNs,
          checkpoint_id: checkpointId,
        },
      },
      checkpoint,
      metadata,
      pendingWrites: writes,
      parentConfig: stored.parentCheckpointId
        ? { configurable: { thread_id: threadId, checkpoint_ns: checkpointNs, checkpoint_id: stored.parentCheckpointId } }
        : undefined,
    };
  }

  async *list(config: RunnableConfig, options?: CheckpointListOptions): AsyncGenerator<CheckpointTuple> {
    const threadId = config.configurable?.thread_id as string | undefined;
    const checkpointNs = config.configurable?.checkpoint_ns;
    let yielded = 0;
    const entries = Object.entries(this.data.checkpoints).sort((a, b) => b[0].localeCompare(a[0]));
    for (const [key, stored] of entries) {
      const parsed = JSON.parse(key) as [string, string, string];
      if (threadId && parsed[0] !== threadId) continue;
      if (checkpointNs !== undefined && parsed[1] !== checkpointNs) continue;
      if (options?.before?.configurable?.checkpoint_id &&
        parsed[2] >= options.before.configurable.checkpoint_id) continue;
      if (options?.limit && yielded >= options.limit) break;

      const metadata = await this.serde.loadsTyped(...decodeTyped(stored.metadata));
      if (options?.filter && !Object.entries(options.filter).every(([name, value]) => metadata[name] === value)) continue;
      const checkpoint = await this.serde.loadsTyped(...decodeTyped(stored.checkpoint));
      yield {
        config: { configurable: { thread_id: parsed[0], checkpoint_ns: parsed[1], checkpoint_id: parsed[2] } },
        checkpoint,
        metadata,
      };
      yielded++;
    }
  }

  async put(
    config: RunnableConfig,
    checkpoint: Checkpoint,
    metadata: CheckpointMetadata,
  ): Promise<RunnableConfig> {
    const threadId = config.configurable?.thread_id as string;
    const checkpointNs = config.configurable?.checkpoint_ns ?? '';
    const checkpointId = checkpoint.id;
    const parentCheckpointId = config.configurable?.checkpoint_id as string | undefined;
    const serializedCheckpoint = this.serde.dumpsTyped(checkpoint);
    const serializedMetadata = this.serde.dumpsTyped(metadata);
    this.data.checkpoints[this.key(threadId, checkpointNs, checkpointId)] = {
      checkpoint: encodeTyped(serializedCheckpoint),
      metadata: encodeTyped(serializedMetadata),
      parentCheckpointId,
    };
    this.save();
    return { configurable: { thread_id: threadId, checkpoint_ns: checkpointNs, checkpoint_id: checkpointId } };
  }

  async putWrites(config: RunnableConfig, writes: PendingWrite[], taskId: string): Promise<void> {
    const threadId = config.configurable?.thread_id as string;
    const checkpointNs = config.configurable?.checkpoint_ns ?? '';
    const checkpointId = config.configurable?.checkpoint_id as string;
    const key = this.key(threadId, checkpointNs, checkpointId);
    const existing = this.data.writes[key] ?? [];
    for (const [channel, value] of writes) {
      existing.push([taskId, channel, encodeTyped(this.serde.dumpsTyped(value))]);
    }
    this.data.writes[key] = existing;
    this.save();
  }
}
