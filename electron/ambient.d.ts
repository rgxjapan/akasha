declare module 'sql.js' {
  export interface SqlValue {
    [index: number]: unknown;
  }
  export interface QueryExecResult {
    columns: string[];
    values: Array<Array<string | number | Uint8Array | null>>;
  }
  export interface Statement {
    bind(values?: unknown[] | Record<string, unknown>): boolean;
    step(): boolean;
    get(params?: unknown[] | Record<string, unknown>): Array<string | number | Uint8Array | null>;
    getAsObject(params?: unknown[] | Record<string, unknown>): Record<string, string | number | Uint8Array | null>;
    free(): boolean;
    reset(): void;
  }
  export interface Database {
    run(sql: string, params?: unknown[] | Record<string, unknown>): Database;
    exec(sql: string, params?: unknown[] | Record<string, unknown>): QueryExecResult[];
    prepare(sql: string, params?: unknown[] | Record<string, unknown>): Statement;
    export(): Uint8Array;
    close(): void;
    getRowsModified(): number;
  }
  export interface SqlJsStatic {
    Database: new (data?: ArrayLike<number> | Buffer | null) => Database;
  }
  export default function initSqlJs(config?: {
    locateFile?: (filename: string, prefix?: string) => string;
  }): Promise<SqlJsStatic>;
}

declare module 'node-stream-zip' {
  export interface ZipEntry {
    name: string;
    size: number;
    compressedSize: number;
    isDirectory: boolean;
    isFile: boolean;
  }
  export class async {
    constructor(options: { file: string; storeEntries?: boolean });
    entries(): Promise<Record<string, ZipEntry>>;
    entry(name: string): Promise<ZipEntry | undefined>;
    entryData(entry: string | ZipEntry): Promise<Buffer>;
    close(): Promise<void>;
  }
  const StreamZip: { async: typeof async };
  export default StreamZip;
}

declare module '7zip-bin' {
  export const path7za: string;
  export const path7x: string;
}

declare module 'node-unrar-js' {
  export interface FileHeader {
    name: string;
    flags: { directory: boolean; encrypted: boolean };
    unpSize: number;
  }
  export interface ArcFile<T> {
    fileHeader: FileHeader;
    extraction?: T;
  }
  export interface Extractor<T> {
    getFileList(): {
      arcHeader: unknown;
      fileHeaders: Generator<FileHeader>;
    };
    extract(options?: { files?: string[] }): {
      arcHeader: unknown;
      files: Generator<ArcFile<T>>;
    };
  }
  export function createExtractorFromData<T = Uint8Array>(options: {
    data: ArrayBufferLike | Uint8Array;
    wasmBinary?: ArrayBufferLike | Uint8Array;
    password?: string;
  }): Promise<Extractor<Uint8Array>>;
  export function createExtractorFromFile(options: {
    filepath: string;
    targetPath?: string;
    wasmBinary?: ArrayBufferLike | Uint8Array;
    password?: string;
  }): Promise<Extractor<null>>;
}
