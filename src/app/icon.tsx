import { ImageResponse } from 'next/og';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

export const runtime = 'nodejs';
export const size = { width: 64, height: 64 };
export const contentType = 'image/png';

export default async function Icon() {
  const logoData = await readFile(
    join(process.cwd(), 'public', 'brand', 'domina-crm.png'),
    'base64'
  );

  return new ImageResponse(
    <div
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        overflow: 'hidden',
        background: '#F6F8FC',
        border: '2px solid #071126',
        borderRadius: 12,
      }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- ImageResponse requires a native image element. */}
      <img
        src={`data:image/png;base64,${logoData}`}
        alt=""
        width={203}
        height={203}
        style={{
          position: 'absolute',
          left: -71,
          top: -38,
        }}
      />
    </div>,
    { ...size }
  );
}
