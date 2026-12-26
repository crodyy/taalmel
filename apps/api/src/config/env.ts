import { z } from 'zod';

const NODE_ENVS = ['development', 'test', 'production'] as const;
const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;

const webOriginSchema = z
  .url({ protocol: /^https?$/ })
  .refine((value) => {
    let url: URL;

    try {
      url = new URL(value);
    } catch {
      return false;
    }

    return (
      url.pathname === '/' &&
      url.search === '' &&
      url.hash === '' &&
      url.username === '' &&
      url.password === ''
    );
  }, 'must be an HTTP(S) origin without a path, query, fragment or credentials')
  .transform((value) => new URL(value).origin);

const webOriginsSchema = z
  .string()
  .trim()
  .min(1, 'must contain at least one origin')
  .default('http://localhost:3000')
  .transform((value) => value.split(',').map((origin) => origin.trim()))
  .pipe(z.array(webOriginSchema).min(1, 'must contain at least one origin'));

const databaseUrlSchema = z
  .string()
  .trim()
  .min(1, 'must not be empty')
  .refine((value) => {
    try {
      const url = new URL(value);
      return url.protocol === 'postgres:' || url.protocol === 'postgresql:';
    } catch {
      return false;
    }
  }, 'must be a postgres:// or postgresql:// URL');

export const envSchema = z.object({
  NODE_ENV: z.enum(NODE_ENVS).default('development'),
  HOST: z.string().trim().min(1, 'must not be empty').default('0.0.0.0'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  LOG_LEVEL: z.enum(LOG_LEVELS).default('info'),
  WEB_ORIGINS: webOriginsSchema,
  DATABASE_URL: databaseUrlSchema,
  // Empty string in .env (e.g. copied verbatim from .env.example) means "not configured".
  SARVAM_API_KEY: z
    .string()
    .trim()
    .transform((value) => (value.length > 0 ? value : undefined))
    .optional(),
  SARVAM_TIMEOUT_SECONDS: z.coerce.number().int().min(1).default(45),
  SARVAM_MAX_RETRIES: z.coerce.number().int().min(0).default(2),
});

export type Env = z.infer<typeof envSchema>;

export class EnvironmentValidationError extends Error {
  readonly issues: readonly string[];

  constructor(issues: string[]) {
    super(`Invalid environment configuration: ${issues.join('; ')}`);
    this.name = 'EnvironmentValidationError';
    this.issues = issues;
  }
}

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = envSchema.safeParse(source);

  if (!result.success) {
    const issues = result.error.issues.map((issue) => {
      const variable = issue.path.length > 0 ? issue.path.map(String).join('.') : 'environment';
      return `${variable}: ${issue.message}`;
    });

    throw new EnvironmentValidationError(issues);
  }

  return result.data;
}
