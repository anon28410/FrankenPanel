export type ExtractedUploadFile = {
  file: File;
  relativePath: string;
};

type FileSystemEntryLike = {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  fullPath?: string;
};

type FileSystemFileEntryLike = FileSystemEntryLike & {
  file: (successCallback: (file: File) => void, errorCallback?: (err: DOMException) => void) => void;
};

type FileSystemDirectoryReaderLike = {
  readEntries: (
    successCallback: (entries: FileSystemEntryLike[]) => void,
    errorCallback?: (err: DOMException) => void
  ) => void;
};

type FileSystemDirectoryEntryLike = FileSystemEntryLike & {
  createReader: () => FileSystemDirectoryReaderLike;
};

function normalizeRelativePath(raw: string): string {
  return raw.replaceAll("\\", "/").replace(/^\/+/, "");
}

function readFileEntry(entry: FileSystemFileEntryLike): Promise<File> {
  return new Promise((resolve, reject) => {
    entry.file(resolve, reject);
  });
}

function readDirectoryBatch(reader: FileSystemDirectoryReaderLike): Promise<FileSystemEntryLike[]> {
  return new Promise((resolve, reject) => {
    reader.readEntries(resolve, reject);
  });
}

async function readAllDirectoryEntries(
  dirEntry: FileSystemDirectoryEntryLike
): Promise<FileSystemEntryLike[]> {
  const reader = dirEntry.createReader();
  const allEntries: FileSystemEntryLike[] = [];

  // Browser FileSystemDirectoryReader returns at most ~100 entries per call;
  // keep reading until an empty array is returned.
  while (true) {
    const batch = await readDirectoryBatch(reader);
    if (batch.length === 0) {
      break;
    }
    allEntries.push(...batch);
  }

  return allEntries;
}

async function traverseEntry(
  entry: FileSystemEntryLike,
  parentPath: string,
  results: ExtractedUploadFile[]
): Promise<void> {
  const currentPath = parentPath ? `${parentPath}/${entry.name}` : entry.name;

  if (entry.isFile) {
    const file = await readFileEntry(entry as FileSystemFileEntryLike);
    results.push({
      file,
      relativePath: normalizeRelativePath(currentPath),
    });
    return;
  }

  if (entry.isDirectory) {
    const children = await readAllDirectoryEntries(entry as FileSystemDirectoryEntryLike);
    for (const child of children) {
      await traverseEntry(child, currentPath, results);
    }
  }
}

/**
 * Extract all files and nested folder entries from a DataTransfer drop event,
 * supporting simultaneous loose files and directories of arbitrary depth.
 */
export async function extractFilesFromDataTransfer(
  dataTransfer: DataTransfer
): Promise<ExtractedUploadFile[]> {
  const items = dataTransfer.items;
  if (!items || items.length === 0) {
    return extractFilesFromFileList(dataTransfer.files);
  }

  const entries: FileSystemEntryLike[] = [];
  const fallbackFiles: File[] = [];

  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    if (item.kind !== "file") continue;

    const getAsEntry = (
      item as DataTransferItem & { webkitGetAsEntry?: () => FileSystemEntryLike | null }
    ).webkitGetAsEntry;

    const entry = typeof getAsEntry === "function" ? getAsEntry.call(item) : null;
    if (entry) {
      entries.push(entry);
    } else {
      const file = item.getAsFile();
      if (file) {
        fallbackFiles.push(file);
      }
    }
  }

  if (entries.length === 0 && fallbackFiles.length === 0) {
    return extractFilesFromFileList(dataTransfer.files);
  }

  const results: ExtractedUploadFile[] = [];
  for (const entry of entries) {
    await traverseEntry(entry, "", results);
  }

  for (const file of fallbackFiles) {
    const rel = file.webkitRelativePath || file.name;
    results.push({ file, relativePath: normalizeRelativePath(rel) });
  }

  return results;
}

/**
 * Extract files from a standard <input type="file"> or webkitdirectory FileList.
 */
export function extractFilesFromFileList(fileList: FileList | null): ExtractedUploadFile[] {
  if (!fileList || fileList.length === 0) return [];
  const results: ExtractedUploadFile[] = [];

  for (let i = 0; i < fileList.length; i += 1) {
    const file = fileList[i];
    const rel = file.webkitRelativePath || file.name;
    results.push({
      file,
      relativePath: normalizeRelativePath(rel),
    });
  }

  return results;
}
