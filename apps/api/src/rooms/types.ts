export const LANGUAGE_VALUES = [
  'hi',
  'bn',
  'ta',
  'te',
  'mr',
  'gu',
  'kn',
  'ml',
  'pa',
  'or',
  'en',
] as const;

export type Language = (typeof LANGUAGE_VALUES)[number];

export const ROLE_VALUES = ['organizer', 'volunteer'] as const;

export type Role = (typeof ROLE_VALUES)[number];

export interface Member {
  id: string;
  name: string;
  language: Language;
  role: Role;
}

export interface RoomState {
  code: string;
  name: string;
  members: Member[];
  messages: unknown[];
  tasks: unknown[];
}

export interface RoomPreview {
  code: string;
  name: string;
  memberCount: number;
}

export interface RoomRecord {
  id: string;
  code: string;
  name: string;
  createdAt: string;
}

export interface StoredMember {
  roomId: string;
  memberId: string;
  name: string;
  language: Language;
  role: Role;
  sessionTokenHash: string;
  joinedAt: string;
  updatedAt: string;
  leftAt: string | null;
}

export interface MemberProfileInput {
  name: string;
  language: Language;
  role: Role;
}

export interface MemberProfilePatch {
  name?: string | undefined;
  language?: Language | undefined;
  role?: Role | undefined;
}

export interface NewStoredMemberInput extends MemberProfileInput {
  roomId: string;
  memberId: string;
  sessionTokenHash: string;
}

export interface AuthenticatedMember {
  room: RoomRecord;
  member: StoredMember;
}

export interface RoomStore {
  createRoom(input: { code: string; name: string }): Promise<RoomRecord>;
  findRoomByCode(code: string): Promise<RoomRecord | null>;
  findMember(roomId: string, memberId: string): Promise<StoredMember | null>;
  insertMember(input: NewStoredMemberInput): Promise<StoredMember>;
  findActiveMemberByTokenHash(tokenHash: string): Promise<AuthenticatedMember | null>;
  listActiveMembers(roomId: string): Promise<StoredMember[]>;
  countActiveMembers(roomId: string): Promise<number>;
  reactivateMember(
    input: MemberProfileInput & { roomId: string; memberId: string },
  ): Promise<StoredMember>;
  updateMember(
    input: MemberProfilePatch & { roomId: string; memberId: string },
  ): Promise<StoredMember>;
  markMemberLeft(roomId: string, memberId: string): Promise<StoredMember>;
  close(): Promise<void>;
}

export class DuplicateRoomCodeError extends Error {
  constructor(code: string) {
    super(`Room code already exists: ${code}`);
    this.name = 'DuplicateRoomCodeError';
  }
}

export class DuplicateMemberError extends Error {
  constructor(roomId: string, memberId: string) {
    super(`Member already exists in room: ${memberId} (${roomId})`);
    this.name = 'DuplicateMemberError';
  }
}

export function toMember(member: StoredMember): Member {
  return {
    id: member.memberId,
    name: member.name,
    language: member.language,
    role: member.role,
  };
}
