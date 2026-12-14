import { DEFAULT_CONFIG, type BlobStore } from '@despawn/server-core';

const PART_BYTES = 1024 * 1024;

/** Stores one session's encrypted bundle in the session object's private SQLite storage. */
export function sqliteBundles(storage: DurableObjectStorage): BlobStore {
  const sql = storage.sql;
  return {
    async put(_id, bytes) {
      storage.transactionSync(() => {
        sql.exec(
          'CREATE TABLE IF NOT EXISTS bundle (part INTEGER PRIMARY KEY, data BLOB NOT NULL)',
        );
        // A restart before the ARMED checkpoint can leave a previous upload to replace.
        sql.exec('DELETE FROM bundle');
        for (let offset = 0; offset < bytes.length; offset += PART_BYTES) {
          sql.exec(
            'INSERT INTO bundle VALUES (?, ?)',
            offset / PART_BYTES,
            new Uint8Array(bytes.subarray(offset, offset + PART_BYTES)).buffer,
          );
        }
      });
    },
    async get() {
      const { size } = sql
        .exec<{ size: number | null }>('SELECT SUM(length(data)) AS size FROM bundle')
        .one();
      if (size === null || size <= 0 || size > DEFAULT_CONFIG.maxBlobBytes) return null;
      const bytes = new Uint8Array(size);
      let offset = 0;
      for (const { part, data } of sql.exec<{ part: number; data: ArrayBuffer }>(
        'SELECT part, data FROM bundle ORDER BY part',
      )) {
        if (offset !== part * PART_BYTES || data.byteLength > size - offset) return null;
        bytes.set(new Uint8Array(data), offset);
        offset += data.byteLength;
      }
      return offset === size ? bytes : null;
    },
    async delete() {
      sql.exec('DROP TABLE IF EXISTS bundle');
    },
  };
}

/** Stores encrypted bundles in the deployment's private R2 bucket. */
export function r2Bundles(bucket: R2Bucket): BlobStore {
  return {
    async put(id, bytes) {
      await bucket.put(`blob/${id}`, new Uint8Array(bytes));
    },
    async get(id) {
      const object = await bucket.get(`blob/${id}`);
      return object === null || object.size > DEFAULT_CONFIG.maxBlobBytes
        ? null
        : new Uint8Array(await object.arrayBuffer());
    },
    delete: (id) => bucket.delete(`blob/${id}`),
  };
}
