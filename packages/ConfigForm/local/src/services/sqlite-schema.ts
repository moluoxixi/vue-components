import type { DatabaseSync } from 'node:sqlite'
import { WorkspaceStorageError } from '@moluoxixi/config-form-model'

const schemaUpgrades = [
  `
    CREATE TABLE workspace_records (
      key TEXT PRIMARY KEY,
      bucket TEXT NOT NULL,
      value TEXT NOT NULL,
      blobs TEXT NOT NULL
    ) STRICT;
    CREATE INDEX workspace_records_bucket_key ON workspace_records (bucket, key);
    CREATE TABLE workspace_metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
  `,
]

export function migrateWorkspaceDatabase(database: DatabaseSync): void {
  database.exec('PRAGMA busy_timeout = 5000')
  database.exec('PRAGMA journal_mode = WAL')
  database.exec('BEGIN IMMEDIATE')
  try {
    const version = Number(database.prepare('PRAGMA user_version').get()?.user_version)
    if (!Number.isInteger(version) || version < 0 || version > schemaUpgrades.length)
      throw new WorkspaceStorageError('STORAGE_INVALID', 'This workspace database was created by an unsupported version.')
    for (let index = version; index < schemaUpgrades.length; index++) {
      database.exec(schemaUpgrades[index]!)
      database.exec(`PRAGMA user_version = ${index + 1}`)
    }
    database.exec('COMMIT')
  }
  catch (error) {
    database.exec('ROLLBACK')
    throw error
  }
}
