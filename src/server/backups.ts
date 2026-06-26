import { copyFile, mkdir, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { basename, join } from 'node:path';
import type { AppDatabase, BackupSnapshotRecord } from './database';

export async function createBackupSnapshot(
  database: AppDatabase,
  options: {
    databasePath: string;
    backupDirectory: string;
    now: string;
    trigger: BackupSnapshotRecord['trigger'];
  }
): Promise<BackupSnapshotRecord> {
  await mkdir(options.backupDirectory, { recursive: true });
  const safeTime = options.now.replaceAll(/[:.]/g, '-');
  const path = join(options.backupDirectory, `${basename(options.databasePath)}.${safeTime}.bak`);
  await copyFile(options.databasePath, path);
  const stats = await stat(path);
  const checksum = createHash('sha256').update(`${path}:${stats.size}:${options.now}`).digest('hex');

  const record: BackupSnapshotRecord = {
    id: `backup:${safeTime}`,
    path,
    createdAt: options.now,
    trigger: options.trigger,
    databaseVersion: 1,
    sizeBytes: stats.size,
    checksum,
    status: 'available'
  };
  database.backups.save(record);
  return record;
}

export async function restoreBackupSnapshot(
  database: AppDatabase,
  options: {
    backupId: string;
    databasePath: string;
    backupDirectory: string;
    now: string;
  }
): Promise<{ preRestore: BackupSnapshotRecord; restored: BackupSnapshotRecord }> {
  const backup = database.backups.list().find((candidate) => candidate.id === options.backupId);
  if (!backup) {
    throw new Error(`Backup not found: ${options.backupId}`);
  }

  const preRestore = await createBackupSnapshot(database, {
    databasePath: options.databasePath,
    backupDirectory: options.backupDirectory,
    now: options.now,
    trigger: 'pre_restore'
  });
  await copyFile(backup.path, options.databasePath);
  database.migrate();
  const restored: BackupSnapshotRecord = { ...backup, status: 'restored' };
  database.backups.save(restored);

  return { preRestore, restored };
}
