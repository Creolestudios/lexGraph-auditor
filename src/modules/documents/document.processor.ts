import { Injectable, Inject, Logger } from '@nestjs/common';
import { NEO4J_DRIVER } from '../database/neo4j.constants';
import { Driver, Session } from 'neo4j-driver';
import { ConfigService } from '@nestjs/config';
import * as pdfParse from 'pdf-parse';

export interface Document {
  id: string;
  name: string;
  type: string;
  status: 'uploaded' | 'processing' | 'processed' | 'failed';
  createdAt: Date;
  processedAt?: Date;
  metadata?: Record<string, any>;
}

@Injectable()
export class DocumentProcessor {
  private readonly logger = new Logger(DocumentProcessor.name);

  constructor(
    @Inject(NEO4J_DRIVER) private readonly neo4jDriver: Driver,
    private readonly configService: ConfigService,
  ) {}

  async processDocument(file: Express.Multer.File): Promise<string> {
    const documentId = `doc_${Date.now()}`;
    const session = this.neo4jDriver.session();

    try {
      // Extract text from file
      let extractedText = '';
      let fileType = this.getFileType(file.mimetype);

      if (fileType === 'pdf') {
        const pdfData = await pdfParse(file.buffer);
        extractedText = pdfData.text;
      } else if (fileType === 'text' || fileType === 'word') {
        extractedText = file.buffer.toString('utf-8');
      } else {
        throw new Error(`Unsupported file type: ${file.mimetype}`);
      }

      // Create document node
      await session.run(
        `CREATE (d:Document {
          id: $id,
          name: $name,
          type: $type,
          status: $status,
          size: $size,
          mimeType: $mimeType,
          extractedText: $extractedText,
          createdAt: datetime(),
          metadata: $metadata
        }) RETURN d`,
        {
          id: documentId,
          name: file.originalname,
          type: fileType,
          status: 'uploaded',
          size: file.size,
          mimeType: file.mimetype,
          extractedText: extractedText.substring(0, 50000), // Limit text length
          metadata: {
            originalName: file.originalname,
            encoding: file.encoding,
          },
        },
      );

      return documentId;
    } catch (error) {
      this.logger.error('Error processing document:', error);
      throw error;
    } finally {
      await session.close();
    }
  }

  private getFileType(mimeType: string): string {
    if (mimeType.includes('pdf')) return 'pdf';
    if (mimeType.includes('word') || mimeType.includes('document')) return 'word';
    if (mimeType.includes('spreadsheet')) return 'excel';
    if (mimeType.includes('text')) return 'text';
    return 'other';
  }
}
