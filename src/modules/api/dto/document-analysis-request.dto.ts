import { ApiProperty } from '@nestjs/swagger';
import { IsOptional, IsBoolean, IsString } from 'class-validator';

export class DocumentAnalysisRequestDto {
  @ApiProperty({
    description: 'Whether to extract entities from the document',
    default: true,
    required: false,
  })
  @IsBoolean()
  @IsOptional()
  extractEntities?: boolean;

  @ApiProperty({
    description: 'Whether to extract obligations from the document',
    default: true,
    required: false,
  })
  @IsBoolean()
  @IsOptional()
  extractObligations?: boolean;

  @ApiProperty({
    description: 'Whether to extract relationships between entities',
    default: true,
    required: false,
  })
  @IsBoolean()
  @IsOptional()
  extractRelationships?: boolean;

  @ApiProperty({
    description: 'Additional options for the analysis',
    required: false,
  })
  @IsString()
  @IsOptional()
  options?: string;
}
