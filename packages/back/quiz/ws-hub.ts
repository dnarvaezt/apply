import { createHash } from "node:crypto"
import type { IncomingMessage } from "node:http"
import type { Duplex } from "node:stream"
import type { QuizClientMessage, QuizServerMessage } from "@apply/shared"

const WS_MAGIC_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
const MAX_FRAME_BYTES = 1_048_576

const WS_OP_TEXT = 0x1
const WS_OP_CLOSE = 0x8
const WS_OP_PING = 0x9
const WS_OP_PONG = 0xa

export function computeAcceptKey(key: string): string {
  // SHA-1 es requerido por RFC 6455 para el handshake WebSocket (Sec-WebSocket-Accept).
  // No es un contexto sensible: no protege contraseñas ni datos, solo valida el protocolo.
  return createHash("sha1").update(`${key.trim()}${WS_MAGIC_GUID}`, "utf-8").digest("base64")
}

function encodeFrame(opcode: number, payload: Buffer): Buffer {
  const len = payload.length
  let header: Buffer
  if (len < 126) {
    header = Buffer.alloc(2)
    header[0] = 0x80 | (opcode & 0x0f)
    header[1] = len
  } else if (len < 65_536) {
    header = Buffer.alloc(4)
    header[0] = 0x80 | (opcode & 0x0f)
    header[1] = 126
    header.writeUInt16BE(len, 2)
  } else {
    header = Buffer.alloc(10)
    header[0] = 0x80 | (opcode & 0x0f)
    header[1] = 127
    header.writeBigUInt64BE(BigInt(len), 2)
  }
  return Buffer.concat([header, payload])
}

class FrameParser {
  private buffer: Buffer = Buffer.alloc(0)

  push(chunk: Buffer): { opcode: number; payload: Buffer }[] {
    this.buffer = Buffer.concat([this.buffer, chunk])
    const frames: { opcode: number; payload: Buffer }[] = []
    while (this.buffer.length >= 2) {
      const opcode = (this.buffer[0] ?? 0) & 0x0f
      const second = this.buffer[1] ?? 0
      const masked = (second & 0x80) !== 0
      let len = second & 0x7f
      let offset = 2
      if (len === 126) {
        if (this.buffer.length < 4) break
        len = this.buffer.readUInt16BE(2)
        offset = 4
      } else if (len === 127) {
        if (this.buffer.length < 10) break
        const big = this.buffer.readBigUInt64BE(2)
        if (big > BigInt(MAX_FRAME_BYTES)) throw new Error("Frame demasiado grande")
        len = Number(big)
        offset = 10
      }
      if (len > MAX_FRAME_BYTES) throw new Error("Frame demasiado grande")
      const total = offset + (masked ? 4 : 0) + len
      if (this.buffer.length < total) break
      let payload: Buffer
      if (masked) {
        payload = Buffer.allocUnsafe(len)
        const dataStart = offset + 4
        for (let i = 0; i < len; i += 1) {
          payload[i] = (this.buffer[dataStart + i] ?? 0) ^ (this.buffer[offset + (i % 4)] ?? 0)
        }
      } else {
        payload = this.buffer.subarray(offset, offset + len)
      }
      frames.push({ opcode, payload })
      this.buffer = this.buffer.subarray(total)
    }
    return frames
  }
}

function parseClientMessage(raw: string): QuizClientMessage | null {
  try {
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== "object" || parsed === null) return null
    const obj = parsed as Record<string, unknown>
    if (obj.type === "start" && typeof obj.url === "string") {
      return { type: "start", url: obj.url }
    }
    if (obj.type === "stop") return { type: "stop" }
    if (obj.type === "retry") return { type: "retry" }
    return null
  } catch {
    return null
  }
}

export class QuizWsHub {
  private readonly clients = new Set<Duplex>()
  private readonly onMessage: (msg: QuizClientMessage) => void
  private readonly onConnect: (socket: Duplex) => void

  constructor(opts: {
    onMessage: (msg: QuizClientMessage) => void
    onConnect: (socket: Duplex) => void
  }) {
    this.onMessage = opts.onMessage
    this.onConnect = opts.onConnect
  }

  handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void {
    const key = req.headers["sec-websocket-key"]
    if (typeof key !== "string" || !key.trim()) {
      socket.write("HTTP/1.1 400 Bad Request\r\n\r\n")
      socket.destroy()
      return
    }
    const accept = computeAcceptKey(key)
    socket.write(
      [
        "HTTP/1.1 101 Switching Protocols",
        "Upgrade: websocket",
        "Connection: Upgrade",
        `Sec-WebSocket-Accept: ${accept}`,
        "",
        "",
      ].join("\r\n"),
    )
    this.clients.add(socket)

    const parser = new FrameParser()
    const cleanup = () => this.clients.delete(socket)
    socket.on("close", cleanup)
    socket.on("error", cleanup)
    const consume = (chunk: Buffer) => {
      let frames: { opcode: number; payload: Buffer }[]
      try {
        frames = parser.push(chunk)
      } catch {
        this.closeSocket(socket)
        return
      }
      for (const frame of frames) {
        if (frame.opcode === WS_OP_CLOSE) {
          this.closeSocket(socket)
          return
        }
        if (frame.opcode === WS_OP_PING) {
          this.writeSafe(socket, encodeFrame(WS_OP_PONG, frame.payload))
          continue
        }
        if (frame.opcode === WS_OP_TEXT) {
          const msg = parseClientMessage(frame.payload.toString("utf-8"))
          if (msg) this.onMessage(msg)
        }
      }
    }
    socket.on("data", consume)
    if (head.length > 0) consume(head)
    this.onConnect(socket)
  }

  private writeSafe(socket: Duplex, frame: Buffer): void {
    if (socket.destroyed || !socket.writable) {
      this.clients.delete(socket)
      return
    }
    socket.write(frame)
  }

  private closeSocket(socket: Duplex): void {
    this.clients.delete(socket)
    if (!socket.destroyed && socket.writable) {
      socket.end(encodeFrame(WS_OP_CLOSE, Buffer.alloc(0)))
    } else {
      socket.destroy()
    }
  }

  send(socket: Duplex, payload: QuizServerMessage): void {
    this.writeSafe(socket, encodeFrame(WS_OP_TEXT, Buffer.from(JSON.stringify(payload), "utf-8")))
  }

  broadcast(payload: QuizServerMessage): void {
    const frame = encodeFrame(WS_OP_TEXT, Buffer.from(JSON.stringify(payload), "utf-8"))
    for (const client of this.clients) this.writeSafe(client, frame)
  }

  closeAll(): void {
    for (const client of [...this.clients]) this.closeSocket(client)
  }
}
