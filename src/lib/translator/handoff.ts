import type { VoiceLanguage } from "../gervis-snoop/voice-copy";

export type TranslatorPair = { source: VoiceLanguage; target: VoiceLanguage };
type Session = { owner: string; pair?: TranslatorPair };

// Only the currently mounted management shell can accept an opening. There is
// deliberately no text, audio or command channel from the translator to voice.
export class TranslatorHandoff {
  private host?: { owner: string; mounted: () => boolean };
  private session: Session | null = null;
  private listeners = new Set<() => void>();
  snapshot = () => this.session;
  serverSnapshot = () => null;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private publish(session: Session | null) {
    this.session = session;
    for (const listener of this.listeners) listener();
  }
  attach(owner: string, mounted: () => boolean) {
    const host = { owner, mounted };
    if (this.session) this.publish(null);
    this.host = host;
    return () => {
      if (this.host !== host) return;
      this.host = undefined;
      if (this.session) this.publish(null);
    };
  }
  open(owner: string, pair: TranslatorPair | undefined, commit: (render: () => void) => void) {
    const host = this.host;
    if (!host || !owner || host.owner !== owner || this.session) return false;
    if (pair && pair.source === pair.target) return false;
    const session = { owner, pair };
    // Let React commit the panel before acknowledging it to the gateway.
    commit(() => this.publish(session));
    if (this.session === session && host === this.host && host.mounted()) return true;
    this.close(session);
    return false;
  }
  close(session: Session) {
    if (this.session === session) this.publish(null);
  }
}

export const translatorHandoff = new TranslatorHandoff();
