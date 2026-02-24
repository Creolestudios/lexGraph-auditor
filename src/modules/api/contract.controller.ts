import {
  Controller,
  Post,
  UploadedFile,
  UseInterceptors,
  Get,
  Param,
  BadRequestException,
  UseGuards,
  Body,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ContractService } from './contract.service';
import { ApiBody, ApiConsumes, ApiOperation, ApiResponse, ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { AuthGuard } from '@nestjs/passport';
import { DocumentAnalysisRequestDto } from './dto/document-analysis-request.dto';

@ApiTags('contracts')
@Controller('contracts')
@ApiBearerAuth()
@UseGuards(AuthGuard('jwt'))
export class ContractController {
  constructor(private readonly contractService: ContractService) {}

  @Post('upload')
  @UseInterceptors(FileInterceptor('file'))
  @ApiOperation({ summary: 'Upload a contract document for analysis' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        file: {
          type: 'string',
          format: 'binary',
        },
      },
    },
  })
  @ApiResponse({ status: 201, description: 'Document uploaded successfully' })
  @ApiResponse({ status: 400, description: 'Invalid file format' })
  async uploadDocument(@UploadedFile() file: Express.Multer.File) {
    if (!file) {
      throw new BadRequestException('No file uploaded');
    }

    try {
      const documentId = await this.contractService.processDocument(file);
      return {
        success: true,
        documentId,
        message: 'Document uploaded and queued for processing',
      };
    } catch (error) {
      throw new BadRequestException(`Failed to process document: ${error.message}`);
    }
  }

  @Post(':id/analyze')
  @ApiOperation({ summary: 'Analyze a contract document' })
  @ApiResponse({ status: 200, description: 'Analysis started' })
  @ApiResponse({ status: 404, description: 'Document not found' })
  async analyzeDocument(
    @Param('id') id: string,
    @Body() analysisRequest: DocumentAnalysisRequestDto,
  ) {
    try {
      await this.contractService.analyzeDocument(id, analysisRequest);
      return {
        success: true,
        message: 'Document analysis started',
      };
    } catch (error) {
      throw new BadRequestException(`Failed to analyze document: ${error.message}`);
    }
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get contract details' })
  @ApiResponse({ status: 200, description: 'Contract details' })
  @ApiResponse({ status: 404, description: 'Contract not found' })
  async getContract(@Param('id') id: string) {
    try {
      return await this.contractService.getContract(id);
    } catch (error) {
      throw new BadRequestException(`Failed to get contract: ${error.message}`);
    }
  }

  @Get(':id/parties')
  @ApiOperation({ summary: 'Get parties involved in a contract' })
  @ApiResponse({ status: 200, description: 'List of parties' })
  @ApiResponse({ status: 404, description: 'Contract not found' })
  async getParties(@Param('id') id: string) {
    try {
      return await this.contractService.getParties(id);
    } catch (error) {
      throw new BadRequestException(`Failed to get parties: ${error.message}`);
    }
  }

  @Get(':id/obligations')
  @ApiOperation({ summary: 'Get obligations in a contract' })
  @ApiResponse({ status: 200, description: 'List of obligations' })
  @ApiResponse({ status: 404, description: 'Contract not found' })
  async getObligations(@Param('id') id: string) {
    try {
      return await this.contractService.getObligations(id);
    } catch (error) {
      throw new BadRequestException(`Failed to get obligations: ${error.message}`);
    }
  }

  @Get(':id/compliance')
  @ApiOperation({ summary: 'Check contract compliance' })
  @ApiResponse({ status: 200, description: 'Compliance check results' })
  @ApiResponse({ status: 404, description: 'Contract not found' })
  async checkCompliance(@Param('id') id: string) {
    try {
      return await this.contractService.checkCompliance(id);
    } catch (error) {
      throw new BadRequestException(`Failed to check compliance: ${error.message}`);
    }
  }
}
