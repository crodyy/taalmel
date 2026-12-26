import { describe, expect, it } from 'vitest';
import { EnvironmentValidationError, loadEnv } from '../../src/config/env.js';

function captureEnvError(source: NodeJS.ProcessEnv): EnvironmentValidationError {
  try {
    loadEnv(source);
  } catch (error) {
    if (error instanceof EnvironmentValidationError) {
      return error;
    }

    throw error;
  }

  throw new Error('Expected environment validation to fail');
}

describe('environment validation', () => {
  it('applies defaults when variables are omitted', () => {
    expect(loadEnv({})).toEqual({
      NODE_ENV: 'development',
      HOST: '0.0.0.0',
      PORT: 4000,
      LOG_LEVEL: 'info',
      WEB_ORIGINS: ['http://localhost:3000'],
    });
  });

  it('parses provided values and normalizes origins', () => {
    expect(
      loadEnv({
        NODE_ENV: 'production',
        HOST: ' 127.0.0.1 ',
        PORT: '8080',
        LOG_LEVEL: 'debug',
        WEB_ORIGINS:
          ' https://app.example.com , https://admin.example.com/ , http://localhost:3001 ',
      }),
    ).toEqual({
      NODE_ENV: 'production',
      HOST: '127.0.0.1',
      PORT: 8080,
      LOG_LEVEL: 'debug',
      WEB_ORIGINS: [
        'https://app.example.com',
        'https://admin.example.com',
        'http://localhost:3001',
      ],
    });
  });

  it('rejects an invalid NODE_ENV', () => {
    const error = captureEnvError({ NODE_ENV: 'staging' });
    expect(error.issues.join(' ')).toContain('NODE_ENV');
  });

  it('rejects an empty HOST', () => {
    const error = captureEnvError({ HOST: '   ' });
    expect(error.issues.join(' ')).toContain('HOST');
  });

  it.each(['not-a-number', '0', '65536', '4000.5'])('rejects invalid PORT %s', (port) => {
    const error = captureEnvError({ PORT: port });
    expect(error.issues.join(' ')).toContain('PORT');
  });

  it('rejects an invalid LOG_LEVEL', () => {
    const error = captureEnvError({ LOG_LEVEL: 'verbose' });
    expect(error.issues.join(' ')).toContain('LOG_LEVEL');
  });

  it.each([
    'http://localhost:3000/app',
    'http://localhost:3000?debug=1',
    'http://user:pass@localhost:3000',
    'ftp://example.com',
    '*',
    'not-a-url',
    'http://localhost:3000,not-a-url',
  ])('rejects invalid WEB_ORIGINS %s', (origins) => {
    const error = captureEnvError({ WEB_ORIGINS: origins });
    expect(error.issues.join(' ')).toContain('WEB_ORIGINS');
  });

  it('lists all validation issues without exposing raw values', () => {
    const error = captureEnvError({ PORT: 'secret-port-value', LOG_LEVEL: 'secret-level-value' });
    expect(error.issues).toHaveLength(2);
    expect(error.message).not.toContain('secret-port-value');
    expect(error.message).not.toContain('secret-level-value');
  });
});
