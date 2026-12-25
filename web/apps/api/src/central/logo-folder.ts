import { access, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { RecordsRefused, sha256, type Logo } from './backup-file.ts';

/**
 * The company logos on the server: one folder, each file named by its
 * fingerprint and never overwritten. The database knows the fingerprint.
 */

type LogoName = Pick<Logo, 'fingerprint' | 'extension'>;

const fileOf = (folder: string, logo: LogoName) => join(folder, `${logo.fingerprint}.${logo.extension}`);

/** Adds the logos that are not there yet, and returns how to take exactly those away again. */
export async function addLogos(folder: string, logos: Iterable<Logo>): Promise<() => Promise<void>> {
  const added: string[] = [];
  const undo = async () => {
    for (const file of added) await rm(file, { force: true });
  };
  try {
    await mkdir(folder, { recursive: true });
    for (const logo of logos) {
      const file = fileOf(folder, logo);
      if (!(await access(file).then(() => true, () => false))) {
        // Under its name only when it is complete.
        added.push(`${file}.partial`, file);
        await writeFile(`${file}.partial`, logo.bytes);
        await rename(`${file}.partial`, file);
      }
      await readLogo(folder, logo);
    }
    return undo;
  } catch (cause) {
    await undo();
    throw cause instanceof RecordsRefused ? cause : new RecordsRefused('The logo folder cannot be used. Nothing was saved.');
  }
}

/** One logo, only if the file is still what its name says. */
export async function readLogo(folder: string, logo: LogoName): Promise<Uint8Array> {
  const bytes = await readFile(fileOf(folder, logo)).then((file) => new Uint8Array(file), () => {
    throw new RecordsRefused('A logo is missing from the logo folder. Nothing was saved.');
  });
  if (sha256(bytes) !== logo.fingerprint) throw new RecordsRefused('A file in the logo folder is not what its name says. Nothing was saved.');
  return bytes;
}
