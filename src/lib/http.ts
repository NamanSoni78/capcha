import { NextResponse } from "next/server";
import { ApiError } from "./errors";

export function ok<T extends Record<string, unknown>>(body: T, status = 200) {
  return NextResponse.json({ errorId: 0, ...body }, { status });
}

export function fail(errorCode: string, errorDescription: string, httpStatus = 400) {
  return NextResponse.json({ errorId: 1, errorCode, errorDescription }, { status: httpStatus });
}

export function failFrom(e: unknown) {
  if (e instanceof ApiError) return fail(e.code, e.message, e.httpStatus);
  const msg = e instanceof Error ? e.message : String(e);
  return fail("ERROR_INTERNAL", msg, 500);
}

/** Reads JSON body; throws ApiError on invalid JSON. */
export async function readJson(req: Request): Promise<unknown> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    throw new ApiError("ERROR_BAD_PARAMETERS", "Request body must be valid JSON");
  }
  return body;
}
