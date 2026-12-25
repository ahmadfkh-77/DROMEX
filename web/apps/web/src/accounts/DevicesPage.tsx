import { useCallback, useEffect, useState } from 'react';

import { DEVICES_API, getJson, isDevice, postJson, type Device } from './api.ts';
import type { Change } from './Confirm.tsx';
import { onePerDevice } from './logic.ts';
import { DeviceRow, Head, LoadFailed } from './parts.tsx';
import { OwnerFrame, useOwnerSession } from './OwnerFrame.tsx';

/**
 * The Owner's Devices screen at `/owner/devices` (DEC-717, section 28.4):
 * every phone and laptop signed in to DROMEX, whose it is, and removing one.
 * A device is added only by signing in on it.
 */

/** Everybody's devices, newest first. */
export function useDevices() {
  const [value, setValue] = useState<Device[] | 'loading' | 'failed'>('loading');
  const load = useCallback(async () => {
    setValue('loading');
    const result = await getJson(DEVICES_API);
    const list = result.data['devices'];
    setValue(result.status === 200 && Array.isArray(list) && list.every(isDevice) ? list : 'failed');
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  return { value, load };
}

export function removeDevice(device: Device, removed: (message: string) => void): Change {
  return {
    title: `Remove ${device.name}?`,
    button: 'Remove device',
    danger: true,
    what: (
      <>
        <p>It stops being connected at once and cannot send anything. To use it again, someone must sign in on it.</p>
        <p>
          <b>It does not erase the device.</b> Records on it can still be read by anyone who can unlock it.
        </p>
      </>
    ),
    send: () => postJson(`${DEVICES_API}/${encodeURIComponent(device.id)}/revoke`),
    done: (data) => {
      if (!isDevice(data['device'])) return false;
      removed(`${device.name} was removed.`);
      return true;
    },
  };
}

export function DevicesPage() {
  const session = useOwnerSession();
  const [change, setChange] = useState<Change | null>(null);
  const [flash, setFlash] = useState('');
  // Raised after a change, so the list is read again.
  const [visit, setVisit] = useState(0);

  const ask = (device: Device) => {
    setFlash('');
    setChange(
      removeDevice(device, (message) => {
        setChange(null);
        setFlash(message);
        setVisit((count) => count + 1);
      }),
    );
  };

  return (
    <OwnerFrame
      current="devices"
      about={{ eyebrow: 'Devices', purpose: 'see and remove devices' }}
      session={session}
      flash={flash}
      change={change}
      back={() => {
        setChange(null);
        requestAnimationFrame(() => document.querySelector<HTMLElement>('.accounts h1')?.focus());
      }}
    >
      <DeviceList key={visit} remove={ask} />
    </OwnerFrame>
  );
}

function DeviceList({ remove }: { remove: (device: Device) => void }) {
  const devices = useDevices();
  const list = devices.value;
  const rows = Array.isArray(list) ? onePerDevice(list) : [];
  const on = rows.filter((row) => row.device.status === 'active');
  const off = rows.filter((row) => row.device.status !== 'active');

  return (
    <div className="stack">
      <Head eyebrow="Devices" title="Phones and laptops" />
      {list === 'loading' && <p role="status">Loading devices…</p>}
      {list === 'failed' && <LoadFailed what="The list" retry={() => void devices.load()} />}
      {Array.isArray(list) && list.length === 0 && (
        <div className="panel stack">
          <h2>No devices yet</h2>
          <p>Open DROMEX on your phone or laptop, then More, Account, and sign in. It appears here.</p>
        </div>
      )}
      {Array.isArray(list) && list.length > 0 && (
        <>
          <p className="help">Every phone and laptop signed in to DROMEX. A new one appears here when someone signs in on it.</p>
          {on.length === 0 ? (
            <p>No device is signed in.</p>
          ) : (
            <ul className="people" aria-label="Signed in">
              {on.map((row) => (
                <DeviceRow key={row.device.id} {...row} named remove={remove} />
              ))}
            </ul>
          )}
          {off.length > 0 && (
            <>
              <h2>No longer signed in</h2>
              <ul className="people" aria-label="No longer signed in">
                {off.map((row) => (
                  <DeviceRow key={row.device.id} {...row} named />
                ))}
              </ul>
            </>
          )}
          {rows.length < list.length && (
            <p className="help">The same device is known by its name and its person. Two phones with the same name that are both signed in stay two lines.</p>
          )}
        </>
      )}
    </div>
  );
}
