let currentStaffToken: string | null = null;
let unauthorizedHandler: (() => void) | null = null;

export function setStaffToken(token: string | null): void {
  currentStaffToken = token;
}

export function getStaffToken(): string | null {
  return currentStaffToken;
}

export function setStaffUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

export async function staffFetch(
  input: RequestInfo | URL,
  init: RequestInit = {}
): Promise<Response> {
  const headers = new Headers(init.headers);
  if (currentStaffToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${currentStaffToken}`);
  }

  const response = await fetch(input, {
    ...init,
    headers,
  });

  if (response.status === 401 && unauthorizedHandler) {
    unauthorizedHandler();
  }

  return response;
}
