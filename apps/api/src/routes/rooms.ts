import type { FastifyPluginCallback } from 'fastify';
import type { RealtimePublisher } from '../realtime/socket.js';
import { AppError } from '../errors/app-error.js';
import {
  createRoomBodySchema,
  createTaskBodySchema,
  joinRoomBodySchema,
  memberParamsSchema,
  messageParamsSchema,
  parseInput,
  renditionParamsSchema,
  respondBodySchema,
  roomParamsSchema,
  sendMessageFieldsSchema,
  summaryParamsSchema,
  taskParamsSchema,
  updateMemberBodySchema,
  updateTaskBodySchema,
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

  app.post('/rooms/:code/messages', async (request, reply) => {
    const { code } = parseInput(roomParamsSchema, request.params);
    const token = extractBearerToken(request.headers.authorization);
    // Authenticate before consuming the upload (protects Sarvam credits).
    await roomService.authenticateRoomMember(code, token);

    let fields: Record<string, unknown> = {};
    let audio: { buffer: Buffer; filename: string; contentType: string } | undefined;
    if (request.isMultipart()) {
      // Iterate all parts: request.file() alone loses fields when no file is present.
      for await (const part of request.parts()) {
        if (part.type === 'file') {
          if (audio !== undefined) continue;
          const chunks: Buffer[] = [];
          for await (const chunk of part.file) {
            chunks.push(Buffer.from(chunk as Uint8Array));
          }
          audio = {
            buffer: Buffer.concat(chunks),
            filename: part.filename,
            contentType: part.mimetype,
          };
        } else {
          fields[part.fieldname] = part.value;
        }
      }
    } else {
      fields = (request.body ?? {}) as Record<string, unknown>;
    }

    const body = parseInput(sendMessageFieldsSchema, fields);
    if (audio === undefined && body.text === undefined) {
      throw new AppError(400, 'EMPTY_MESSAGE', 'Provide message text or an audio file');
    }

    const result = await roomService.sendMessage(code, token, {
      clientId: body.clientId,
      ...(body.text !== undefined ? { text: body.text } : {}),
      ...(audio !== undefined ? { audio } : {}),
      ...(body.durationSeconds !== undefined ? { durationSeconds: body.durationSeconds } : {}),
    });
    publisher.publishState(result.roomCode, result.broadcastState);
    reply.status(result.duplicate ? 200 : 201);
    return { duplicate: result.duplicate, state: result.state };
  });

  app.get('/rooms/:code/messages/:messageId/audio', async (request, reply) => {
    const { code, messageId } = parseInput(messageParamsSchema, request.params);
    const token = extractBearerToken(request.headers.authorization);
    const { audio, contentType } = await roomService.getMessageAudio(code, token, messageId);
    return reply.type(contentType).send(audio);
  });

  app.get(
    '/rooms/:code/messages/:messageId/renditions/:language/audio',
    async (request, reply) => {
      const { code, messageId, language } = parseInput(renditionParamsSchema, request.params);
      const token = extractBearerToken(request.headers.authorization);
      const audio = await roomService.getRenditionAudio(code, token, messageId, language);
      return reply.type('audio/wav').send(audio);
    },
  );

  app.post('/rooms/:code/tasks', async (request, reply) => {
    const { code } = parseInput(roomParamsSchema, request.params);
    const token = extractBearerToken(request.headers.authorization);
    const body = parseInput(createTaskBodySchema, request.body);
    const result = await roomService.createTask(code, token, body);
    publisher.publishState(result.broadcastState.code, result.broadcastState);
    reply.status(201);
    return { task: result.task, state: result.state };
  });

  app.patch('/rooms/:code/tasks/:taskId', async (request) => {
    const { code, taskId } = parseInput(taskParamsSchema, request.params);
    const token = extractBearerToken(request.headers.authorization);
    const body = parseInput(updateTaskBodySchema, request.body);
    const result = await roomService.updateTask(code, token, taskId, body);
    publisher.publishState(result.broadcastState.code, result.broadcastState);
    return { task: result.task, state: result.state };
  });

  app.post('/rooms/:code/tasks/:taskId/respond', async (request) => {
    const { code, taskId } = parseInput(taskParamsSchema, request.params);
    const token = extractBearerToken(request.headers.authorization);
    const body = parseInput(respondBodySchema, request.body);
    const result = await roomService.respondToTask(code, token, taskId, body.action);
    publisher.publishState(result.broadcastState.code, result.broadcastState);
    return { task: result.task, state: result.state };
  });

  app.post('/rooms/:code/summary', async (request) => {
    const { code } = parseInput(roomParamsSchema, request.params);
    const token = extractBearerToken(request.headers.authorization);
    return roomService.summarize(code, token);
  });

  app.post('/rooms/:code/summaries/:summaryId/audio', async (request, reply) => {
    const { code, summaryId } = parseInput(summaryParamsSchema, request.params);
    const token = extractBearerToken(request.headers.authorization);
    const { audio, contentType } = await roomService.getSummaryAudio(code, token, summaryId);
    return reply.type(contentType).send(audio);
  });

  done();
};
