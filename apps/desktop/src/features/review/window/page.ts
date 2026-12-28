// The nonce in the page's content security policy, which the summary's editor's style elements
// carry, from `app.info`, once per page load.

import { useEffect, useState } from 'react';

import { client } from '../../../window/ipc.ts';
import { contract as app } from '../../app/contract.ts';

let asked: Promise<string> | undefined;
let known: string | undefined;

/** Asks for the page's nonce, so the summary's editor is there from the dialog's first frame. */
export function readNonce(): Promise<string> {
  asked ??= client(app)
    .info()
    .then((info) => info.nonce)
    .catch((error: unknown) => {
      console.error("Lo couldn't read the page's nonce:", error);
      return '';
    })
    .then((found) => (known = found));
  return asked;
}

/**
 * The page's nonce, once `app.info` has said. If it can't say, it's empty, so the editor's styles
 * are refused rather than let in some other way.
 */
export function useNonce(): string | undefined {
  const [nonce, setNonce] = useState(known);
  useEffect(() => {
    let live = true;
    void readNonce().then((found) => {
      if (live) setNonce(found);
    });
    return () => {
      live = false;
    };
  }, []);
  return nonce;
}
