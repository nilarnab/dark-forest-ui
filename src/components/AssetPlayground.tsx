import { useState } from 'react'
import { RadioSignalPreview } from './RadioSignalPreview'
import { PAPreview } from './PAPreview'
import { SoundtrackPreview } from './SoundtrackPreview'

export function AssetPlayground() {
  const [jet, setJet] = useState(false)
  const [rcs, setRcs] = useState(false)
  const [asset, setAsset] = useState<'ship' | 'radio' | 'pa' | 'soundtrack'>('ship')
  return (
    <main className="asset-playground">
      <nav className="asset-preview-tabs">
        <button aria-pressed={asset === 'ship'} onClick={() => setAsset('ship')}>SHIP</button>
        <button aria-pressed={asset === 'radio'} onClick={() => setAsset('radio')}>RADIO SIGNAL</button>
        <button aria-pressed={asset === 'pa'} onClick={() => setAsset('pa')}>PA SYSTEM</button>
        <button aria-pressed={asset === 'soundtrack'} onClick={() => setAsset('soundtrack')}>SOUNDTRACK</button>
      </nav>
      {asset === 'soundtrack' ? <SoundtrackPreview /> : asset === 'pa' ? <PAPreview /> : asset === 'radio' ? <div className="asset-radio-preview"><RadioSignalPreview /></div> : <>
      <div className="asset-ship-preview">
        {jet && <img className="asset-ship-exhaust" src={`${import.meta.env.BASE_URL}icons/ship-exhaust.svg`} alt="" />}
        <img className="asset-ship-body" src={`${import.meta.env.BASE_URL}icons/satellite-ship.svg`} alt="Satellite ship with solar panels" />
        {rcs && <img className="asset-ship-rcs" src={`${import.meta.env.BASE_URL}icons/ship-rcs.svg`} alt="Two white braking thrusters" />}
      </div>
      <div className="asset-jet-controls">
        <button className="asset-jet-toggle" aria-pressed={jet} onClick={() => setJet(!jet)}>JET · {jet ? 'ON' : 'OFF'}</button>
        <button className="asset-jet-toggle" aria-pressed={rcs} onClick={() => setRcs(!rcs)}>RCS · {rcs ? 'ON' : 'OFF'}</button>
      </div>
      </>}
    </main>
  )
}
