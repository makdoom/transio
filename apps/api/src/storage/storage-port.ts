export interface CreatePresignedPutUrlParams {
  shareToken: string;
  contentLength: number;
}

export interface CreatePresignedGetUrlParams {
  shareToken: string;
}

export interface DeleteObjectParams {
  shareToken: string;
}

/**
 * Narrow port for generating presigned object storage URLs and deleting Encrypted Blobs.
 */
export interface StoragePort {
  createPresignedPutUrl(params: CreatePresignedPutUrlParams): Promise<string>;
  createPresignedGetUrl(params: CreatePresignedGetUrlParams): Promise<string>;
  deleteObject(params: DeleteObjectParams): Promise<void>;
}
