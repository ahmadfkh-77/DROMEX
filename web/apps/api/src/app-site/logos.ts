import type { Pool } from 'pg';

import { sha256 } from '../central/backup-file.ts';
import { addLogos, readLogo } from '../central/logo-folder.ts';
import { NotSaved } from './saving.ts';

/** The company logos: the picture in a folder, its fingerprint in the database. */

export interface Logos {
  add(bytes: Uint8Array): Promise<{ fingerprint: string; extension: string }>;
  /** Null: there is none with this fingerprint. */
  read(fingerprint: string): Promise<{ bytes: Uint8Array; extension: string } | null>;
}

const PICTURES: ReadonlyArray<[extension: string, begin: readonly number[]]> = [
  ['png', [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]],
  ['jpg', [0xff, 0xd8, 0xff]],
];
const LARGEST = 2_000_000;

export function createLogos({ pool, folder }: { pool: Pool; folder: string }): Logos {
  const extensionOf = async (fingerprint: string) => {
    const { rows } = await pool.query<{ extension: string }>('SELECT extension FROM dromex_media WHERE fingerprint = $1', [fingerprint]);
    return rows[0]?.extension;
  };

  return {
    async add(bytes) {
      const extension = PICTURES.find(([, begin]) => begin.every((byte, i) => bytes[i] === byte))?.[0];
      if (extension === undefined) throw new NotSaved('Choose a PNG or JPEG picture.');
      if (bytes.length > LARGEST) throw new NotSaved('This picture is too large. Choose a smaller one.');
      const fingerprint = sha256(bytes);
      const known = await extensionOf(fingerprint);
      if (known !== undefined) return { fingerprint, extension: known };
      await addLogos(folder, [{ fingerprint, extension, bytes }]);
      await pool.query('INSERT INTO dromex_media (fingerprint, extension, byte_count) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [fingerprint, extension, bytes.length]);
      return { fingerprint, extension };
    },

    async read(fingerprint) {
      const extension = await extensionOf(fingerprint);
      return extension === undefined ? null : { extension, bytes: await readLogo(folder, { fingerprint, extension }) };
    },
  };
}
