export interface CreatePresignedPutUrlParams {
  shareToken: string;
  contentLength: number;
}

/**
 * Narrow port for generating presigned object storage URLs.
 */
export interface StoragePort {
  createPresignedPutUrl(params: CreatePresignedPutUrlParams): Promise<string>;
}
