// For specs only: a stand-in for Google's sign-in script.
import type { GoogleAccountsId } from '../letter-google-button.component';

/** Google's script as the button sees it: remembers each configuration and draws a stand-in button. */
export function fakeGoogle() {
  const configs: Parameters<GoogleAccountsId['initialize']>[0][] = [];
  const google: GoogleAccountsId = {
    initialize: (config) => void configs.push(config),
    renderButton: (parent) => {
      parent.replaceChildren(Object.assign(document.createElement('button'), { textContent: 'Continue with Google' }));
    },
  };
  /** Presses the button: Google calls back with a token for the latest configuration. */
  const press = (credential: string) => configs.at(-1)?.callback({ credential });
  return { google, configs, press };
}
