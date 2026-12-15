import { createSignal, Match, onCleanup, Show, Switch } from 'solid-js'
import type { AcornBridge } from 'acorn-plugin-sdk'
import { Alert, Button, CodeBlock, ConfirmButton, Inline, SettingsSection, Spinner, Stack, Text } from 'acorn-plugin-sdk/remote'
import { CHANGED_CHANNEL, LOGIN_PATH, LOGOUT_PATH, REFRESH_PATH, STATE_PATH, type State } from '../wire.ts'
import { ConnectSection } from './ConnectSection.tsx'
import { HostSection } from './HostSection.tsx'
import { message } from './model.ts'
import { NamesSection } from './NamesSection.tsx'

// Settings > Machines > Dev tunnels, for the Node picked in Settings. The node half owns devtunnel
// and its processes; this page reads its state and asks. Each Node is set up on its own: share from
// one, connect from another.

export type Model = {
  bridge: AcornBridge
  state: () => State | null
  /** The action running, so its own button spins and the others wait. */
  pending: () => string | null
  /** Runs an action that answers the new state. Its failure shows where `failure` is asked with a
   *  prefix of `key`, so it lands on the card or section the person used. True when it worked. */
  ask: (key: string, work: () => Promise<State>) => Promise<boolean>
  failure: (prefix: string) => string | null
}

export function SettingsPage(props: { bridge: AcornBridge }) {
  const [state, setState] = createSignal<State | null>(null)
  const [loadError, setLoadError] = createSignal<string | null>(null)
  const [pending, setPending] = createSignal<string | null>(null)
  const [failed, setFailed] = createSignal<{ key: string; text: string } | null>(null)
  const api = props.bridge.api

  const ask = async (key: string, work: () => Promise<State>) => {
    setFailed(null)
    setPending(key)
    try {
      setState(await work())
      return true
    } catch (error) {
      setFailed({ key, text: message(error) })
      return false
    } finally {
      setPending(null)
    }
  }
  const failure = (prefix: string) => {
    const entry = failed()
    return entry && entry.key.startsWith(prefix) ? entry.text : null
  }
  const load = () =>
    void api.get<State>(STATE_PATH).then(
      (next) => {
        setLoadError(null)
        setState(next)
      },
      (error) => setLoadError(message(error)),
    )
  // A frame from the node half re-reads quietly, so the buttons don't flicker while a tunnel talks.
  load()
  onCleanup(props.bridge.events.on(CHANGED_CHANNEL, load))

  const model: Model = { bridge: props.bridge, state, pending, ask, failure }
  const install = () => {
    const cli = state()?.cli
    return cli && !cli.installed ? cli.install : null
  }
  const version = () => {
    const cli = state()?.cli
    return cli?.installed ? cli.version : ''
  }
  const signingIn = () => {
    const account = state()?.account
    return account?.state === 'signing-in' ? account : null
  }
  const signedInAs = () => {
    const account = state()?.account
    return account?.state === 'signed-in' ? account.label : null
  }
  const login = (provider: 'github' | 'microsoft') => void ask(`account:${provider}`, () => api.post<State>(LOGIN_PATH, { provider }))

  return (
    <>
      <SettingsSection
        id="account"
        label="Sign-in"
        description="Microsoft dev tunnels. Sign in with the same account on every Node that shares or connects."
      >
        <Stack gap="row">
          <Show when={failure('account')}>{(text) => <Alert tone="danger">{text()}</Alert>}</Show>
          <Switch fallback={<Spinner />}>
            <Match when={!state() && loadError()}>
              {(text) => (
                <Alert tone="danger" title="Couldn't reach this Node's Dev tunnels">
                  <Stack gap="inline">
                    <Text wrap>{text()}</Text>
                    <Inline>
                      <Button size="sm" onPress={load}>
                        Try again
                      </Button>
                    </Inline>
                  </Stack>
                </Alert>
              )}
            </Match>
            <Match when={install()}>
              {(command) => (
                <Stack gap="row">
                  <Text wrap>devtunnel isn't installed on this Node. Install it, then check again.</Text>
                  <CodeBlock copy size="sm">{command()}</CodeBlock>
                  <Inline>
                    <Button busy={pending() === 'account:refresh'} disabled={pending() !== null} onPress={() => void ask('account:refresh', () => api.post<State>(REFRESH_PATH))}>
                      Check again
                    </Button>
                  </Inline>
                </Stack>
              )}
            </Match>
            <Match when={signingIn()}>
              {(prompt) => (
                <Show when={prompt().code && prompt().url} fallback={<Inline><Spinner /><Text tone="muted">Starting sign-in…</Text></Inline>}>
                  <Stack gap="row">
                    <Text wrap>Enter this code on the sign-in page. This page moves on by itself.</Text>
                    <CodeBlock copy size="sm">{prompt().code ?? ''}</CodeBlock>
                    <Inline>
                      <Button variant="solid" onPress={() => void props.bridge.ui.openUrl(prompt().url ?? '')}>
                        Open the sign-in page
                      </Button>
                      <Button variant="ghost" disabled={pending() !== null} onPress={() => void ask('account:cancel', () => api.del<State>(LOGIN_PATH))}>
                        Cancel
                      </Button>
                    </Inline>
                  </Stack>
                </Show>
              )}
            </Match>
            <Match when={signedInAs()}>
              {(label) => (
                <Inline spread>
                  <Inline>
                    <Text>{`Signed in as ${label()}`}</Text>
                    <Text tone="muted">{`devtunnel ${version()}`}</Text>
                  </Inline>
                  <ConfirmButton
                    size="sm"
                    variant="outline"
                    confirmLabel="Sign out?"
                    tip="Stops every tunnel this Node hosts or connects to"
                    disabled={pending() !== null}
                    onConfirm={() => void ask('account:logout', () => api.post<State>(LOGOUT_PATH))}
                  >
                    Sign out
                  </ConfirmButton>
                </Inline>
              )}
            </Match>
            <Match when={state()}>
              <Inline>
                <Button variant="solid" busy={pending() === 'account:github'} disabled={pending() !== null} onPress={() => login('github')}>
                  Sign in with GitHub
                </Button>
                <Button busy={pending() === 'account:microsoft'} disabled={pending() !== null} onPress={() => login('microsoft')}>
                  Sign in with Microsoft
                </Button>
              </Inline>
            </Match>
          </Switch>
        </Stack>
      </SettingsSection>

      <HostSection model={model} />
      <ConnectSection model={model} />
      <NamesSection model={model} />
    </>
  )
}
