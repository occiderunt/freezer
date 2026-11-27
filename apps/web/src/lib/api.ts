const SERVER_API = process.env.API_URL ?? "http://localhost:4000";
export const CLIENT_API = process.env.NEXT_PUBLIC_API_BASE ?? "/v1";

async function unwrap(res: Response) {
  const text = await res.text();
  const body = text ? JSON.parse(text) : null;
  if (!res.ok) {
    const message =
      (body && (body.message || body.error)) || `Request failed with ${res.status}`;
    throw new ApiError(Array.isArray(message) ? message.join(", ") : String(message), res.status);
  }
  return body;
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

/** Server components call the API directly over the compose network. */
export async function apiServer<T>(path: string, token: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${SERVER_API}/v1${path}`, {
    ...init,
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
      ...(init?.headers ?? {}),
    },
    cache: "no-store",
  });
  return unwrap(res);
}

/** Client components go through nginx on the same origin. */
export async function apiClient<T>(path: string, token: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${CLIENT_API}${path}`, {
    ...init,
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
      ...(init?.headers ?? {}),
    },
    cache: "no-store",
  });
  return unwrap(res);
}
