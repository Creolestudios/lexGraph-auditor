import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { DocumentProcessor } from './document.processor';
import { DocumentAnalyzer } from './document.analyzer';

@Module({
  imports: [ConfigModule],
  providers: [DocumentProcessor, DocumentAnalyzer],
  exports: [DocumentProcessor, DocumentAnalyzer],
})
export class DocumentsModule {}
