import type { FastifyPluginCallback } from 'fastify';
import type { RealtimePublisher } from '../realtime/socket.js';
import {
  createRoomBodySchema,
  joinRoomBodySchema,
  memberParamsSchema,
  parseInput,
  roomParamsSchema,
  updateMemberBodySchema,
} from '../rooms/schemas.js';
import type { RoomService } from '../rooms/service.js';
import { extractBearerToken } from '../rooms/session.js';

export interface RoomRoutesOptions {
  roomService: RoomService;
  publisher: RealtimePublisher;
}

export const roomRoutes: FastifyPluginCallback<RoomRoutesOptions> = (app, options, done) => {
  const { roomService, publisher } = options;

  app.post('/rooms', async (request, reply) => {
    const body = parseInput(createRoomBodySchema, request.body);
    const room = await roomService.createRoom(body.name);

    reply.status(201);
    return { code: room.code, name: room.name };
  });

  app.get('/rooms/:code/preview', async (request) => {
    const { code } = parseInput(roomParamsSchema, request.params);
    return roomService.getPreview(code);
  });

  app.get('/rooms/:code', async (request) => {
    const { code } = parseInput(roomParamsSchema, request.params);
    const token = extractBearerToken(request.headers.authorization);
    return roomService.getRoomState(code, token);
  });

  app.post('/rooms/:code/join', async (request) => {
    const { code } = parseInput(roomParamsSchema, request.params);
    const body = parseInput(joinRoomBodySchema, request.body);
    const token = extractBearerToken(request.headers.authorization);
    const result = await roomService.joinRoom(code, body, token);

    if (result.joined) {
      publisher.publishMemberJoined(result.room.code, result.member, result.state);
    }

    return result.token === null
      ? { member: result.member }
      : { member: result.member, token: result.token };
  });

  app.patch('/rooms/:code/members/:memberId', async (request) => {
    const { code, memberId } = parseInput(memberParamsSchema, request.params);
    const body = parseInput(updateMemberBodySchema, request.body);
    const token = extractBearerToken(request.headers.authorization);
    const result = await roomService.updateMember(code, memberId, body, token);

    publisher.publishMemberUpdated(result.room.code, result.member, result.state);

    return { member: result.member };
  });

  app.delete('/rooms/:code/members/:memberId', async (request) => {
    const { code, memberId } = parseInput(memberParamsSchema, request.params);
    const token = extractBearerToken(request.headers.authorization);
    const result = await roomService.leaveRoom(code, memberId, token);

    await publisher.publishMemberLeft(result.room.code, result.memberId, result.state);

    return { memberId: result.memberId, leftAt: result.leftAt };
  });

  done();
};
