import type { FastifyPluginCallback } from 'fastify';
import type { RealtimePublisher } from '../realtime/socket.js';
import { AppError } from '../errors/app-error.js';
import {
  createGuestSessionBodySchema,
  createRoomBodySchema,
  createTaskBodySchema,
  guestJoinBodySchema,
  joinRoomBodySchema,
  memberParamsSchema,
  messageParamsSchema,
  parseInput,
  renditionParamsSchema,
  respondBodySchema,
  roomParamsSchema,
  sendMessageFieldsSchema,
  summaryBodySchema,
  summaryParamsSchema,
  taskParamsSchema,
  updateMemberBodySchema,
  updateTaskBodySchema,
} from '../rooms/schemas.js';
import type { RoomService } from '../rooms/service.js';
import {
  buildGuestCookie,
  buildGuestCookieClear,
  extractBearerToken,
  GUEST_COOKIE_NAME,
  parseCookieHeader,
} from '../rooms/session.js';
import type { FastifyRequest } from 'fastify';

export interface RoomRoutesOptions {
  roomService: RoomService;
  publisher: RealtimePublisher;
  guestCookieSecure: boolean;
  webOrigins: string[];
}

export const roomRoutes: FastifyPluginCallback<RoomRoutesOptions> = (app, options, done) => {
  const { roomService, publisher } = options;

  const assertAllowedOrigin = (request: FastifyRequest): void => {
    const origin = request.headers.origin;
    if (origin !== undefined && !options.webOrigins.includes(origin)) {
      throw new AppError(403, 'ORIGIN_NOT_ALLOWED', 'Request origin is not allowed');
    }
  };

  const guestTokenFrom = (request: FastifyRequest): string | null =>
    parseCookieHeader(request.headers.cookie, GUEST_COOKIE_NAME);

  app.post('/guest-sessions', async (request, reply) => {
    assertAllowedOrigin(request);
    const body = parseInput(createGuestSessionBodySchema, request.body);
    const result = await roomService.createGuestSession(body);
    reply
      .status(201)
      .header('Set-Cookie', buildGuestCookie(result.token, { secure: options.guestCookieSecure }));
    return {
      guest: { id: result.guest.id, name: result.guest.name, role: result.guest.role },
      expiresAt: result.guest.expiresAt,
    };
  });

  app.get('/guest-sessions/me', async (request) => {
    const result = await roomService.getGuestSession(guestTokenFrom(request));
    return {
      guest: { id: result.guest.id, name: result.guest.name, role: result.guest.role },
      activeMembership:
        result.activeMembership === null
          ? null
          : {
              roomId: result.activeMembership.roomId,
              memberId: result.activeMembership.memberId,
              language: result.activeMembership.listeningLanguage,
              historyAfterSeq: result.activeMembership.historyAfterSeq,
            },
      activeRoomCode: result.activeRoomCode,
      expiresAt: result.guest.expiresAt,
    };
  });

  app.get('/guest-sessions/me/rooms', async (request) => {
    return roomService.getGuestRooms(guestTokenFrom(request));
  });

  app.delete('/guest-sessions/me', async (request, reply) => {
    assertAllowedOrigin(request);
    await roomService.revokeGuestSession(guestTokenFrom(request));
    reply
      .status(204)
      .header('Set-Cookie', buildGuestCookieClear({ secure: options.guestCookieSecure }))
      .send();
  });

  app.post('/rooms', async (request, reply) => {
    const body = parseInput(createRoomBodySchema, request.body);
    const createdByMemberId = await roomService.resolveCreatorId(
      guestTokenFrom(request),
      extractBearerToken(request.headers.authorization),
    );
    const room = await roomService.createRoom(body.name, createdByMemberId);

    reply.status(201);
    return { code: room.code, name: room.name };
  });

  app.delete('/rooms/:code', async (request) => {
    const { code } = parseInput(roomParamsSchema, request.params);
    if (guestTokenFrom(request) !== null) {
      assertAllowedOrigin(request);
    }
    const room = await roomService.authorizeRoomDeletion(
      code,
      guestTokenFrom(request),
      extractBearerToken(request.headers.authorization),
    );
    // Notify sockets while the room channel still exists, then delete
    // (cascade), then disconnect so clients cannot keep interacting.
    await publisher.publishRoomDeleted(room.code);
    await roomService.deleteAuthorizedRoom(room);
    await publisher.disconnectRoomSockets(room.code);
    return { deleted: true, code: room.code };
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
    const token = extractBearerToken(request.headers.authorization);
    const guestToken = guestTokenFrom(request);

    const result =
      guestToken !== null
        ? await (async () => {
            assertAllowedOrigin(request);
            const body = parseInput(guestJoinBodySchema, request.body);
            const guest = await roomService.resolveGuestSession(guestToken);
            return roomService.joinRoomAsGuest(code, guest, body.language);
          })()
        : await roomService.joinRoom(code, parseInput(joinRoomBodySchema, request.body), token);

    if (result.switchedFrom !== undefined) {
      await publisher.publishMemberLeft(
        result.switchedFrom.code,
        result.member.id,
        result.switchedFrom.state,
      );
    }

    if (result.joined) {
      publisher.publishMemberJoined(result.room.code, result.member, result.state);
    }

    return result.token === null
      ? { member: result.member }
      : { member: result.member, token: result.token };
  });

  app.post('/rooms/:code/socket-credential', async (request) => {
    const { code } = parseInput(roomParamsSchema, request.params);
    const guestToken = guestTokenFrom(request);
    if (guestToken !== null) {
      assertAllowedOrigin(request);
    }
    const bearerToken = extractBearerToken(request.headers.authorization);
    return roomService.issueSocketCredential(code, guestToken, bearerToken);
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
      ...(body.turnToken !== undefined ? { turnToken: body.turnToken } : {}),
    });
    publisher.publishState(result.roomCode, result.broadcastState);
    reply.status(result.duplicate ? 200 : result.status === 'pending' ? 202 : 201);
    return {
      duplicate: result.duplicate,
      state: result.state,
      messageId: result.messageId,
      status: result.status,
    };
  });

  app.get('/rooms/:code/messages/:messageId/audio', async (request, reply) => {
    const { code, messageId } = parseInput(messageParamsSchema, request.params);
    const token = extractBearerToken(request.headers.authorization);
    const { audio, contentType } = await roomService.getMessageAudio(code, token, messageId);
    return reply.type(contentType).send(audio);
  });

  app.get('/rooms/:code/messages/:messageId/renditions/:language/audio', async (request, reply) => {
    const { code, messageId, language } = parseInput(renditionParamsSchema, request.params);
    const token = extractBearerToken(request.headers.authorization);
    const audio = await roomService.getRenditionAudio(code, token, messageId, language);
    return reply.type('audio/wav').send(audio);
  });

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
    const body = parseInput(summaryBodySchema, request.body ?? {});
    return roomService.summarize(code, token, body.recapLanguage);
  });

  app.post('/rooms/:code/summaries/:summaryId/audio', async (request, reply) => {
    const { code, summaryId } = parseInput(summaryParamsSchema, request.params);
    const token = extractBearerToken(request.headers.authorization);
    const { audio, contentType } = await roomService.getSummaryAudio(code, token, summaryId);
    return reply.type(contentType).send(audio);
  });

  done();
};
