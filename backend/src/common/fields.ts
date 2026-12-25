/** One decorator per DTO field: validation and Swagger documentation together. */
import { applyDecorators } from '@nestjs/common';
import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsISO8601, IsNumber, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';

type Opt = { optional?: boolean; example?: unknown; description?: string };
const field = (o: Opt, api: object, ...rules: PropertyDecorator[]) =>
  applyDecorators(ApiProperty({ required: !o.optional, example: o.example, description: o.description, ...api } as any), ...(o.optional ? [IsOptional()] : []), ...rules);

export const Str = (o: Opt & { min?: number; max?: number; pattern?: RegExp } = {}) =>
  field(o, { type: String }, IsString(), MinLength(o.min ?? 1), MaxLength(o.max ?? 200), ...(o.pattern ? [Matches(o.pattern)] : []));
export const Int = (o: Opt & { min?: number; max?: number } = {}) =>
  field(o, { type: Number }, Type(() => Number), IsInt(), Min(o.min ?? 0), Max(o.max ?? 1_000_000_000));
export const Num = (o: Opt & { min: number; max: number }) =>
  field(o, { type: Number }, Type(() => Number), IsNumber(), Min(o.min), Max(o.max));
export const Bool = (o: Opt = {}) => field(o, { type: Boolean }, IsBoolean());
export const Uuid = (o: Opt = {}) => field(o, { type: String, format: 'uuid' }, IsUUID());
export const When = (o: Opt = {}) => field(o, { type: String, format: 'date-time' }, IsISO8601({ strict: true }));
export const OneOf = (values: readonly string[], o: Opt = {}) => field(o, { enum: values }, IsIn(values));
export const Strs = (o: Opt = {}) => field(o, { type: [String] }, IsArray(), ArrayMaxSize(30), IsString({ each: true }), MaxLength(500, { each: true }));

export class PageQuery {
  @Int({ optional: true, min: 1, max: 100, example: 20 }) limit = 20;
  @Int({ optional: true, max: 100_000, example: 0 }) offset = 0;
}
