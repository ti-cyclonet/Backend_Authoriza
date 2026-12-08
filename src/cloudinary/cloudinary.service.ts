import { Injectable, Optional } from '@nestjs/common';
import { v2 as cloudinary, UploadApiResponse } from 'cloudinary';
import { ConfigService } from '@nestjs/config';
import { Readable } from 'stream';
import { PlatformCostsService } from '../platform-costs/platform-costs.service';

@Injectable()
export class CloudinaryService {
  private folderPrefix: string;

  constructor(
    private configService: ConfigService,
    @Optional() private readonly platformCosts?: PlatformCostsService,
  ) {
    this.folderPrefix = this.configService.get<string>('CLOUDINARY_FOLDER_PREFIX') || '';
  }

  /** Consumo de Cloudinary para los indicadores de costos de plataformas. */
  private trackUpload(result: { bytes?: number } | undefined) {
    this.platformCosts?.track({ application: 'Authoriza', platform: 'CLOUDINARY', metric: 'uploads', quantity: 1 });
    if (result?.bytes) this.platformCosts?.track({ application: 'Authoriza', platform: 'CLOUDINARY', metric: 'upload_bytes', quantity: result.bytes });
  }

  private prefixFolder(folder: string): string {
    const cleanFolder = folder.replace(/^\//, '');
    return this.folderPrefix ? `${this.folderPrefix}/${cleanFolder}` : cleanFolder;
  }

  async uploadImage(
    file: Express.Multer.File,
    folder: string = '',
  ): Promise<UploadApiResponse> {
    const originalName = file.originalname || 'file';
    const nameWithoutExt = originalName.replace(/\.[^/.]+$/, '').replace(/[^a-zA-Z0-9_-]/g, '_');
    const timestamp = Date.now();

    const result = await new Promise<UploadApiResponse>((resolve, reject) => {
      const uploadStream = cloudinary.uploader.upload_stream(
        { 
          folder: this.prefixFolder(folder), 
          resource_type: 'image',
          public_id: `${nameWithoutExt}_${timestamp}`,
          access_mode: 'public',
        },
        (error, result) => {
          if (error) return reject(error);
          this.trackUpload(result);
          resolve(result);
        },
      );

      const readable = new Readable();
      readable.push(file.buffer);
      readable.push(null);
      readable.pipe(uploadStream);
    });

    return result;
  }

  async uploadPDF(
    pdfBuffer: Buffer,
    fileName: string,
    folder: string = 'contracts'
  ): Promise<UploadApiResponse> {
    console.log(`Uploading PDF: ${fileName} to folder: ${this.prefixFolder(folder)}`);
    console.log(`PDF buffer size: ${pdfBuffer.length} bytes`);
    
    const result = await new Promise<UploadApiResponse>((resolve, reject) => {
      const uploadStream = cloudinary.uploader.upload_stream(
        { 
          folder: this.prefixFolder(folder),
          resource_type: 'raw',
          public_id: fileName,
          use_filename: true,
          unique_filename: false
        },
        (error, result) => {
          if (error) {
            console.error('Cloudinary upload error:', error);
            return reject(error);
          }
          console.log('Cloudinary upload success:', result.secure_url);
          this.trackUpload(result);
          resolve(result);
        },
      );

      const readable = new Readable();
      readable.push(pdfBuffer);
      readable.push(null);
      readable.pipe(uploadStream);
    });

    return result;
  }

  /**
   * Generate a signed URL for a Cloudinary resource that bypasses delivery restrictions.
   */
  generateSignedUrl(publicUrl: string): string {
    // Extract resource_type, version, and public_id from the secure_url
    // URL format: https://res.cloudinary.com/{cloud}/{resource_type}/upload/v{version}/{public_id}
    const match = publicUrl.match(/\/([^/]+)\/upload\/v(\d+)\/(.+)$/);
    if (!match) return publicUrl;

    const resourceType = match[1]; // 'image' or 'raw'
    const publicId = match[3]; // includes folder path

    // Generate signed URL - keeps type 'upload' but adds signature
    const signedUrl = cloudinary.url(publicId, {
      resource_type: resourceType,
      type: 'upload',
      sign_url: true,
      secure: true,
    });

    return signedUrl;
  }

  async deleteImageByUrl(url: string): Promise<void> {
    const publicId = this.extractPublicId(url);
    if (!publicId) return;
    await cloudinary.uploader.destroy(publicId);
  }

  async deletePDFByUrl(url: string): Promise<void> {
    const publicId = this.extractPDFPublicId(url);
    if (!publicId) return;
    await cloudinary.uploader.destroy(publicId, { resource_type: 'raw' });
  }

  /**
   * URL firmada para leer un PDF de contrato desde el servidor. La cuenta de
   * Cloudinary bloquea la entrega pública de PDF (responde 401 "deny or ACL
   * failure"), así que se descarga por la API con la firma de la cuenta.
   * Si la URL no es de Cloudinary, se devuelve tal cual.
   */
  pdfFetchUrl(url: string): string {
    const match = url.match(/\/raw\/upload\/(?:v\d+\/)?([^?#]+)$/);
    if (!match) return url;
    return cloudinary.utils.private_download_url(decodeURIComponent(match[1]), '', {
      resource_type: 'raw',
      type: 'upload',
    });
  }

  private extractPublicId(url: string): string | null {
    const prefix = this.folderPrefix ? `${this.folderPrefix}/` : '';
    const pattern = new RegExp(`\\/${prefix.replace(/\//g, '\\/')}?applications\\/([^/.]+)\\.(jpg|png|jpeg|gif|webp)`);
    const match = url.match(pattern);
    return match ? `${prefix}applications/${match[1]}` : null;
  }

  private extractPDFPublicId(url: string): string | null {
    const prefix = this.folderPrefix ? `${this.folderPrefix}/` : '';
    const pattern = new RegExp(`\\/${prefix.replace(/\//g, '\\/')}?contracts\\/([^/.]+)\\.pdf`);
    const match = url.match(pattern);
    return match ? `${prefix}contracts/${match[1]}` : null;
  }
}
