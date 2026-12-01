import { createServer, type IncomingMessage, type Server, type ServerResponse } from "http";

/**
 * 가짜 lab-system (127.0.0.1, 임의 포트) — 로그인 연동 시험용. 배포된 lab-system 은 부르지 않는다.
 * 응답 모양은 lab-system apps/server 의 POST /auth/login · GET /users/me 와 같다.
 */

export interface LabStubAccount {
  password: string;
  name: string;
  /** false = 임시 비밀번호 상태 */
  passwordChanged?: boolean;
  isActive?: boolean;
}

export type LabStubMode = "normal" | "error500" | "drop";

export interface LabStub {
  /** 앱 LAB_AUTH_URL 로 쓸 주소 (…/api/v1) */
  url: string;
  accounts: Map<string, LabStubAccount>;
  mode: LabStubMode;
  /** 받은 요청 (경로) */
  calls: string[];
  close(): Promise<void>;
}

function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

async function readBody(req: IncomingMessage): Promise<unknown> {
  let raw = "";
  for await (const chunk of req) raw += String(chunk);
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

export async function startLabStub(): Promise<LabStub> {
  const stub = { accounts: new Map(), mode: "normal", calls: [] } as unknown as LabStub;
  const server: Server = createServer((req, res) => {
    void (async () => {
      stub.calls.push(req.url ?? "");
      if (stub.mode === "drop") {
        req.socket.destroy();
        return;
      }
      if (stub.mode === "error500") return send(res, 500, { message: "서버 내부 오류" });

      if (req.method === "POST" && req.url === "/api/v1/auth/login") {
        const body = await readBody(req);
        const { email, password } =
          typeof body === "object" && body !== null
            ? (body as { email?: string; password?: string })
            : {};
        const account = email ? stub.accounts.get(email.toLowerCase()) : undefined;
        if (!account || account.isActive === false || account.password !== password) {
          return send(res, 401, {
            success: false,
            statusCode: 401,
            message: "이메일 또는 비밀번호가 올바르지 않습니다",
          });
        }
        const passwordChanged = account.passwordChanged !== false;
        return send(res, 201, {
          accessToken: `lab-token:${email?.toLowerCase()}:${passwordChanged ? 1 : 0}`,
          user: { email: email?.toLowerCase(), name: account.name, passwordChanged },
        });
      }
      if (req.method === "GET" && req.url === "/api/v1/users/me") {
        const [, email, pwc] = (req.headers.authorization ?? "").replace("Bearer ", "").split(":");
        const account = email ? stub.accounts.get(email) : undefined;
        if (!account) return send(res, 401, { message: "Unauthorized" });
        if (pwc === "0") return send(res, 403, { message: "비밀번호를 먼저 변경해주세요" });
        return send(res, 200, {
          id: 1,
          email,
          name: account.name,
          isActive: account.isActive !== false,
          passwordChanged: true,
        });
      }
      send(res, 404, { message: "Not Found" });
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  stub.url = `http://127.0.0.1:${port}/api/v1`;
  stub.close = () =>
    new Promise<void>((resolve) => {
      server.closeAllConnections();
      server.close(() => resolve());
    });
  return stub;
}
