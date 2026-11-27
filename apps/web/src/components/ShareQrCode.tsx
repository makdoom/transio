import QRCode from 'qrcode';
import { useMemo } from 'react';

interface ShareQrCodeProps {
  value: string;
}

const QR_SIZE = 168;

/**
 * Renders a scannable QR code locally as an SVG using the Web/JS QRCode encoder.
 * Never makes external network requests.
 */
export function ShareQrCode({ value }: ShareQrCodeProps) {
  const { viewBoxSize, pathData } = useMemo(() => {
    const qr = QRCode.create(value, { errorCorrectionLevel: 'M' });
    const moduleCount = qr.modules.size;
    const margin = 4;
    const totalSize = moduleCount + margin * 2;
    const commands: string[] = [];

    for (let row = 0; row < moduleCount; row += 1) {
      for (let col = 0; col < moduleCount; col += 1) {
        if (qr.modules.get(row, col)) {
          commands.push(`M${col + margin},${row + margin}h1v1h-1z`);
        }
      }
    }

    return {
      viewBoxSize: totalSize,
      pathData: commands.join(''),
    };
  }, [value]);

  return (
    <svg
      role="img"
      aria-label="Share QR code"
      data-qr-value={value}
      width={QR_SIZE}
      height={QR_SIZE}
      viewBox={`0 0 ${viewBoxSize} ${viewBoxSize}`}
      shapeRendering="crispEdges"
      className="rounded bg-white p-1.5"
    >
      <rect width={viewBoxSize} height={viewBoxSize} fill="#ffffff" />
      <path d={pathData} fill="#09090b" />
    </svg>
  );
}
