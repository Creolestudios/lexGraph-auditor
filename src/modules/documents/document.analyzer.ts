import { Injectable, Inject, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { GoogleGenerativeAI } from '@google/generative-ai';
import { NEO4J_DRIVER } from '../database/neo4j.constants';
import { Driver, Session } from 'neo4j-driver';

export interface ContractClause {
  type: string;
  text: string;
  startIndex: number;
  endIndex: number;
  metadata: {
    confidence: number;
    pageNumber?: number;
  };
}

export interface ContractParty {
  name: string;
  role: string;
  type: 'individual' | 'organization';
  metadata?: Record<string, any>;
}

export interface ContractObligation {
  type: string;
  description: string;
  parties: string[];
  effectiveDate?: Date;
  expirationDate?: Date;
  metadata?: Record<string, any>;
}

@Injectable()
export class DocumentAnalyzer {
  private readonly logger = new Logger(DocumentAnalyzer.name);
  private genAI: GoogleGenerativeAI;

  constructor(
    @Inject(NEO4J_DRIVER) private readonly neo4jDriver: Driver,
    private readonly configService: ConfigService,
  ) {
    const apiKey = this.configService.get<string>('GOOGLE_API_KEY');
    if (!apiKey) {
      throw new Error('GOOGLE_API_KEY is not configured');
    }
    this.genAI = new GoogleGenerativeAI(apiKey);
  }

  async analyzeContract(documentId: string, text: string): Promise<void> {
    const session = this.neo4jDriver.session();
    
    try {
      // Update document status to processing
      await session.run(
        `MATCH (d:Document {id: $documentId})
         SET d.status = 'processing', d.updatedAt = datetime()
         RETURN d`,
        { documentId },
      );

      // Analyze the document using Google's Generative AI
      const model = this.genAI.getGenerativeModel({ model: "gemini-pro" });
      
      // Extract contract information
      const extractionPrompt = `
      Analyze the following contract text and extract the following information in JSON format:
      1. parties: Array of {name: string, role: string, type: 'individual' | 'organization'}
      2. clauses: Array of {type: string, text: string, startIndex: number, endIndex: number}
      3. obligations: Array of {type: string, description: string, parties: string[]}
      4. effectiveDate: string (ISO format)
      5. expirationDate: string (ISO format)
      
      Contract Text:
      ${text.substring(0, 10000)}`; // Limit text length for demo

      const result = await model.generateContent(extractionPrompt);
      const response = await result.response;
      
      let analysis;
      try {
        analysis = JSON.parse(response.text());
      } catch (parseError) {
        // If JSON parsing fails, try to extract JSON from the response
        const jsonMatch = response.text().match(/\{[\s\S]*\}/);
        if (jsonMatch) {
          analysis = JSON.parse(jsonMatch[0]);
        } else {
          throw new Error('Failed to parse analysis response');
        }
      }

      // Save analysis to Neo4j
      await this.saveAnalysisToNeo4j(session, documentId, analysis);

      // Update document status to processed
      await session.run(
        `MATCH (d:Document {id: $documentId})
         SET d.status = 'processed', 
             d.processedAt = datetime(),
             d.metadata = $metadata
         RETURN d`,
        {
          documentId,
          metadata: {
            analysisComplete: true,
            analysisDate: new Date().toISOString(),
            effectiveDate: analysis.effectiveDate,
            expirationDate: analysis.expirationDate,
          },
        },
      );

      this.logger.log(`Successfully analyzed document ${documentId}`);
    } catch (error) {
      this.logger.error(`Error analyzing document ${documentId}:`, error);
      
      // Update document status to failed
      await session.run(
        `MATCH (d:Document {id: $documentId})
         SET d.status = 'failed',
             d.error = $error,
             d.updatedAt = datetime()
         RETURN d`,
        {
          documentId,
          error: error.message,
        },
      );
      
      throw error;
    } finally {
      await session.close();
    }
  }

  private async saveAnalysisToNeo4j(
    session: Session,
    documentId: string,
    analysis: any,
  ): Promise<void> {
    const { parties = [], clauses = [], obligations = [] } = analysis;

    // Save parties
    for (const party of parties) {
      await session.run(
        `MATCH (d:Document {id: $documentId})
         MERGE (p:Party {name: $name, type: $type})
         ON CREATE SET 
           p.id = $id, 
           p.role = $role, 
           p.createdAt = datetime()
         ON MATCH SET 
           p.updatedAt = datetime()
         MERGE (d)-[r:HAS_PARTY]->(p)
         RETURN r`,
        {
          documentId,
          id: `party_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
          name: party.name,
          type: party.type,
          role: party.role,
        },
      );
    }

    // Save clauses
    for (const clause of clauses) {
      await session.run(
        `MATCH (d:Document {id: $documentId})
         CREATE (c:Clause {
           id: $id,
           type: $type,
           text: $text,
           startIndex: $startIndex,
           endIndex: $endIndex,
           createdAt: datetime()
         })
         CREATE (d)-[r:HAS_CLAUSE]->(c)
         RETURN r`,
        {
          documentId,
          id: `clause_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
          ...clause,
        },
      );
    }

    // Save obligations
    for (const obligation of obligations) {
      await session.run(
        `MATCH (d:Document {id: $documentId})
         CREATE (o:Obligation {
           id: $id,
           type: $type,
           description: $description,
           createdAt: datetime()
         })
         CREATE (d)-[r:HAS_OBLIGATION]->(o)
         WITH o
         UNWIND $parties as partyName
         MATCH (p:Party {name: partyName})
         CREATE (p)-[r2:HAS_OBLIGATION]->(o)
         RETURN r2`,
        {
          documentId,
          id: `oblig_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
          ...obligation,
        },
      );
    }
  }
}
