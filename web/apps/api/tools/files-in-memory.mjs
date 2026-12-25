// The phone's storage, for the app's backup code on the server: files in
// memory, by the same name. tools/build-app-rules.ts puts this file where the
// app asks for "expo-file-system". Anything else the app could ask of it is
// not here, so it would fail instead of doing half of it.
export const filesInMemory = new Map();

export class File {
  constructor(uri) {
    this.uri = uri;
  }

  async bytes() {
    const bytes = filesInMemory.get(this.uri);
    if (bytes === undefined) throw new Error('There is no such file.');
    return bytes;
  }
}

export async function getInfoAsync(uri) {
  return { exists: filesInMemory.has(uri), isDirectory: false };
}
