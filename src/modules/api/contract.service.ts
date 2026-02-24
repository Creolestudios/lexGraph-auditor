import { Injectable, Inject, Logger } from '@nestjs/common';
import { NEO4J_DRIVER } from '../database/neo4j.constants';
import { Driver, Session } from 'neo4j-driver';
import { ConfigService } from '@nestjs/config';
import { DocumentProcessor } from '../documents/document.processor';
import { DocumentAnalyzer } from '../documents/document.analyzer';
import { DocumentAnalysisRequestDto } from './dto/document-analysis-request.dto';

@Injectable()
export class ContractService {
  private readonly logger = new Logger(ContractService.name);

  constructor(
    @Inject(NEO4J_DRIVER) private readonly neo4jDriver: Driver,
    private readonly configService: ConfigService,
    private readonly documentProcessor: DocumentProcessor,
    private readonly documentAnalyzer: DocumentAnalyzer,
  ) {}

  async processDocument(file: Express.Multer.File): Promise<string> {
    return this.documentProcessor.processDocument(file);
  }

  async analyzeDocument(documentId: string, analysisRequest: DocumentAnalysisRequestDto): Promise<void> {
    const session = this.neo4jDriver.session();
    
    try {
      // Get document text from Neo4j
      const result = await session.run(
        `MATCH (d:Document {id: $documentId})
         RETURN d.extractedText as text`,
        { documentId },
      );

      if (result.records.length === 0) {
        throw new Error('Document not found');
      }

      const text = result.records[0].get('text') || '';

      // Analyze the document
      await this.documentAnalyzer.analyzeContract(documentId, text);
    } catch (error) {
      this.logger.error(`Error analyzing document ${documentId}:`, error);
      throw error;
    } finally {
      await session.close();
    }
  }

  async getContract(id: string): Promise<any> {
    const session = this.neo4jDriver.session();
    
    try {
      const result = await session.run(
        `MATCH (d:Document {id: $id})
         OPTIONAL MATCH (d)-[r]-(related)
         RETURN d, collect(DISTINCT {type: type(r), node: properties(related)}) as relatedNodes`,
        { id },
      );

      if (result.records.length === 0) {
        throw new Error('Document not found');
      }

      const document = result.records[0].get('d').properties;
      const relatedNodes = result.records[0].get('relatedNodes');

      return {
        ...document,
        relatedNodes,
      };
    } finally {
      await session.close();
    }
  }

  async getParties(documentId: string): Promise<any[]> {
    const session = this.neo4jDriver.session();
    
    try {
      const result = await session.run(
        `MATCH (d:Document {id: $documentId})-[:HAS_PARTY]->(p:Party)
         RETURN collect(properties(p)) as parties`,
        { documentId },
      );

      return result.records[0]?.get('parties') || [];
    } finally {
      await session.close();
    }
  }

  async getObligations(documentId: string): Promise<any[]> {
    const session = this.neo4jDriver.session();
    
    try {
      const result = await session.run(
        `MATCH (d:Document {id: $documentId})-[:HAS_OBLIGATION]->(o:Obligation)
         OPTIONAL MATCH (o)<-[:HAS_OBLIGATION]-(p:Party)
         WITH o, collect(DISTINCT p) as parties
         RETURN collect({
           obligation: properties(o),
           parties: [party IN parties | properties(party)]
         }) as obligations`,
        { documentId },
      );

      return result.records[0]?.get('obligations') || [];
    } finally {
      await session.close();
    }
  }

  async checkCompliance(documentId: string): Promise<{
    documentId: string;
    isCompliant: boolean;
    issues: string[];
    lastChecked: string;
  }> {
    const session = this.neo4jDriver.session();
    
    try {
      const result = await session.run(
        `MATCH (d:Document {id: $documentId})
         OPTIONAL MATCH (d)-[:HAS_OBLIGATION]->(o:Obligation)
         RETURN d.analysis as analysis, collect(o.description) as obligations`,
        { documentId },
      );

      const record = result.records[0];
      const obligations = record?.get('obligations') || [];
      
      // Simple compliance check (example)
      const issues: string[] = [];
      
      // Check for indemnification clauses
      const hasIndemnification = obligations.some((obligation: string) => 
        obligation?.toLowerCase().includes('indemnify')
      );
      
      if (hasIndemnification) {
        issues.push('Contains indemnification clause');
      }

      // Check for limitation of liability
      const hasLimitation = obligations.some((obligation: string) => 
        obligation?.toLowerCase().includes('limitation of liability')
      );
      
      if (hasLimitation) {
        issues.push('Contains limitation of liability clause');
      }

      return {
        documentId,
        isCompliant: issues.length === 0,
        issues,
        lastChecked: new Date().toISOString(),
      };
    } finally {
      await session.close();
    }
  }
}
