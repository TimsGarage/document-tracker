import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  __setApiBase,
  ApiError,
  listDocuments,
  updateDocument,
  uploadDocument,
  fileUrl,
  wsBase
} from '../src/lib/api';

afterEach(() => {
  vi.unstubAllGlobals();
  __setApiBase(null);
});

function mockFetch(handler: (url: string, init?: RequestInit) => Response) {
  const spy = vi.fn((input: unknown, init?: RequestInit) =>
    Promise.resolve(handler(String(input), init))
  );
  vi.stubGlobal('fetch', spy);
  return spy;
}

const okJson = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' }
  });

describe('api client', () => {
  it('uses the configured base url', () => {
    __setApiBase('http://nas.local:8080');
    expect(fileUrl(5)).toBe('http://nas.local:8080/api/files/5');
    expect(wsBase()).toBe('ws://nas.local:8080');
  });

  it('listDocuments builds the query string', async () => {
    __setApiBase('http://x:1');
    const spy = mockFetch(() => okJson([]));
    await listDocuments({ folderId: 'unfiled', tagId: 3, q: 'paper' });
    const url = spy.mock.calls[0][0] as string;
    expect(url).toBe('http://x:1/api/documents?folderId=unfiled&tagId=3&q=paper');
  });

  it('listDocuments omits empty params', async () => {
    __setApiBase('http://x:1');
    const spy = mockFetch(() => okJson([]));
    await listDocuments();
    expect(spy.mock.calls[0][0]).toBe('http://x:1/api/documents');
  });

  it('uploadDocument sends multipart with fields', async () => {
    __setApiBase('http://x:1');
    const spy = mockFetch(() => okJson({ id: 1 }));
    const file = new File(['%PDF-1.4'], 'paper.pdf', { type: 'application/pdf' });
    await uploadDocument(file, { title: 'Paper', folderId: 2, tagIds: [4, 5] });
    const init = spy.mock.calls[0][1]!;
    expect(init.method).toBe('POST');
    const fd = init.body as FormData;
    expect(fd.get('title')).toBe('Paper');
    expect(fd.get('folderId')).toBe('2');
    expect(fd.get('tagIds')).toBe('4,5');
    expect((fd.get('file') as File).name).toBe('paper.pdf');
  });

  it('updateDocument sends PATCH json', async () => {
    __setApiBase('http://x:1');
    const spy = mockFetch(() => okJson({ id: 9 }));
    await updateDocument(9, { title: 'New', folderId: null });
    const [url, init] = spy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://x:1/api/documents/9');
    expect(init.method).toBe('PATCH');
    expect(JSON.parse(init.body as string)).toEqual({ title: 'New', folderId: null });
  });

  it('throws ApiError with server error message', async () => {
    __setApiBase('http://x:1');
    mockFetch(() => okJson({ error: 'only PDF files are supported' }, 415));
    await expect(listDocuments()).rejects.toMatchObject({
      status: 415,
      message: 'only PDF files are supported'
    });
    await expect(listDocuments()).rejects.toBeInstanceOf(ApiError);
  });

  it('returns undefined for 204', async () => {
    __setApiBase('http://x:1');
    mockFetch(() => new Response(null, { status: 204 }));
    const { deleteDocument } = await import('../src/lib/api');
    await expect(deleteDocument(3)).resolves.toBeUndefined();
  });
});
