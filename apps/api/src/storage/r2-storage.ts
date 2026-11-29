import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type {
  CreatePresignedGetUrlParams,
  CreatePresignedPutUrlParams,
  DeleteObjectParams,
  StoragePort,
} from './storage-port.js';

export interface R2StorageConfig {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucketName: string;
  presignExpiresInSeconds?: number;
}

/**
 * Cloudflare R2 implementation of StoragePort using S3-compatible presigned URLs.
 */
export function createR2Storage({
  accountId,
  accessKeyId,
  secretAccessKey,
  bucketName,
  presignExpiresInSeconds = 900,
}: R2StorageConfig): StoragePort {
  const client = new S3Client({
    region: 'auto',
    endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId,
      secretAccessKey,
    },
  });

  return {
    async createPresignedPutUrl({ shareToken, contentLength }: CreatePresignedPutUrlParams) {
      const command = new PutObjectCommand({
        Bucket: bucketName,
        Key: `shares/${shareToken}`,
        ContentLength: contentLength,
        ContentType: 'application/octet-stream',
      });

      return getSignedUrl(client, command, { expiresIn: presignExpiresInSeconds });
    },
    async createPresignedGetUrl({ shareToken }: CreatePresignedGetUrlParams) {
      const command = new GetObjectCommand({
        Bucket: bucketName,
        Key: `shares/${shareToken}`,
      });

      return getSignedUrl(client, command, { expiresIn: presignExpiresInSeconds });
    },
    async deleteObject({ shareToken }: DeleteObjectParams) {
      const command = new DeleteObjectCommand({
        Bucket: bucketName,
        Key: `shares/${shareToken}`,
      });

      await client.send(command);
    },
  };
}
