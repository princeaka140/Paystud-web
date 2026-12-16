import { useState } from 'react';
import { encodeMedia, mediaUrl } from '../shared/chainMedia.js';

export function ChainMedia({ file, banner = false }) {
  if (!file) return null;
  try {
    const url = mediaUrl(file, banner);
    return file.type.startsWith('image/') ? <img className={banner ? 'bounty-banner' : 'chain-attachment'} src={url} alt={file.name} loading="lazy" /> : <video className="chain-attachment" src={url} controls preload="metadata" playsInline aria-label={file.name} />;
  } catch { return <p className="coral">This attachment failed validation and cannot be displayed.</p>; }
}

export function MediaUpload({ files, onChange, imagesOnly = false, multiple = false, disabled = false, label }) {
  const [error, setError] = useState('');
  const [reading, setReading] = useState(false);
  const upload = async event => {
    const selected = Array.from(event.target.files || []);
    event.target.value = '';
    if (!selected.length) return;
    setError('');
    setReading(true);
    try {
      if (multiple && selected.length + files.length > 4) throw Error('Attach up to four images or video demos.');
      const encoded = await Promise.all(selected.map(file => encodeMedia(file, imagesOnly)));
      onChange(multiple ? [...files, ...encoded] : encoded.slice(0, 1));
    } catch (cause) { setError(cause.message); }
    finally { setReading(false); }
  };
  return <div className="media-upload">
    <label className="field">{label}<input type="file" accept={imagesOnly ? 'image/png,image/jpeg,image/gif,image/webp' : 'image/png,image/jpeg,image/gif,image/webp,video/mp4,video/webm'} multiple={multiple} disabled={disabled || reading} onChange={upload} /></label>
    <p className="muted">{reading ? 'Checking file…' : 'Up to 2 MB per file. Images and video demos are stored on-chain. The total network fee is calculated before one wallet approval.'}</p>
    {error && <p className="coral" role="alert">{error}</p>}
    <div className="attachment-previews">{files.map((file, index) => <div key={index}><ChainMedia file={file} banner={imagesOnly} /><span>{file.name} · {(file.size / 1024).toFixed(1)} KB</span><button className="text-btn" type="button" disabled={disabled} onClick={() => onChange(files.filter((_, item) => item !== index))}>Remove attachment</button></div>)}</div>
  </div>;
}