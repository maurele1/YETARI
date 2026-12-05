import { describe, expect, it } from 'vitest';
import { amzDate, sha256Hex, signV4 } from '../../src/media/sigv4';

describe('AWS Signature V4', () => {
  // AWS documentation example "GET Object" (Signature Version 4, header-based auth).
  it('matches the published example signature', () => {
    const auth = signV4(
      { accessKeyId: 'AKIAIOSFODNN7EXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY', region: 'us-east-1' },
      {
        method: 'GET',
        url: new URL('https://examplebucket.s3.amazonaws.com/test.txt'),
        headers: {
          host: 'examplebucket.s3.amazonaws.com',
          range: 'bytes=0-9',
          'x-amz-content-sha256': sha256Hex(''),
          'x-amz-date': '20130524T000000Z',
        },
        payloadHash: sha256Hex(''),
        amzDate: '20130524T000000Z',
      },
    );
    expect(auth).toBe(
      'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request,SignedHeaders=host;range;x-amz-content-sha256;x-amz-date,Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41',
    );
  });

  it('formats the request date', () => {
    expect(amzDate(new Date('2026-12-05T08:09:10.123Z'))).toBe('20261205T080910Z');
  });
});
