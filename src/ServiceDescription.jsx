import { useEffect, useState } from 'react';
import { useChain } from './ChainContext.jsx';
import { readServiceDescription } from './solana/tutorMetadata.js';

export default function ServiceDescription({ offer }) {
  const { readProgram } = useChain();
  const [description, setDescription] = useState(offer.description || '');
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    setError('');
    if (!readProgram || offer.description) { setDescription(offer.description || ''); return; }
    let active = true;
    setDescription('');
    readServiceDescription(readProgram.provider.connection, offer).then(value => { if (active) setDescription(value); }).catch(cause => { if (active) setError(cause.message); });
    return () => { active = false; };
  }, [offer, readProgram, revision]);
  if (error) return <div><p className="coral" role="alert">Service description could not be loaded.</p><button className="text-btn" type="button" onClick={() => setRevision(value => value + 1)}>Retry description</button></div>;
  return description ? <div className="service-description"><h3>About this session</h3><p>{description}</p></div> : null;
}