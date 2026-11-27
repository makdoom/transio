export interface CreatePresignedPutUrlParams {
  shareToken: string;
  contentLength: number;
}

export interface CreatePresignedGetUrlParams {
  shareToken: string;
}

/**
 * Narrow port for generating presigned object storage URLs.
 */
export interface StoragePort {
  createPresignedPutUrl(params: CreatePresignedPutUrlParams): Promise<string>;
  createPresignedGetUrl(params: CreatePresignedGetUrlParams): Promise<string>;
}
