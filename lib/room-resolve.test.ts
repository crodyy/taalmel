import { describe, expect, it } from 'vitest';
import { extractRoomCode, normalizeRoomCode, roomUrl } from './room-resolve';

describe('room URL resolution (bare /room regression)', () => {
  it('normalizes codes to uppercase ASCII', () => {
    expect(normalizeRoomCode(' k7p2qx ')).toBe('K7P2QX');
  });

  it('builds the coded room URL, never bare /room', () => {
    expect(roomUrl('k7p2qx')).toBe('/room?room=K7P2QX');
  });

  it('extracts a code from a pasted invite link', () => {
    expect(extractRoomCode('https://taalmel.example/join?room=k7p2qx')).toBe('K7P2QX');
  });

  it('extracts a raw code with whitespace', () => {
    expect(extractRoomCode('  k7p2qx  ')).toBe('K7P2QX');
  });

  it('rejects invalid codes', () => {
    expect(extractRoomCode('short')).toBeNull();
    expect(extractRoomCode('K7-P2QX!')).toBeNull();
    expect(extractRoomCode('')).toBeNull();
  });
});
