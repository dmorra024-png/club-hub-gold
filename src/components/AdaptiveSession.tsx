import { useEffect, useRef, useState, type ComponentProps } from "react";
import { flushSync } from "react-dom";
import { useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import type { AccountAccess } from "@/lib/access-context";
import { getClubAccessControl } from "@/lib/club-access-control.functions";
import { adaptiveTurn } from "@/lib/adaptive.functions";
import { contextOnScreen, missingFields, onDevice } from "@/lib/adaptive/device";
import { initialState } from "@/lib/adaptive/planner";
import { issue, line, type Result } from "@/lib/adaptive/protocol";
import { getLocalCatalogAliases } from "@/lib/voice/catalog-aliases";
import { voiceOwner, applicationPorts } from "@/lib/voice/application-ports";
import { applyDeepgramDraft } from "@/lib/deepgram-draft-actions";
import { targetPath } from "@/lib/snoop-conversation";
import { voiceCopy, type VoiceLanguage } from "@/lib/gervis-snoop/voice-copy";
import { handleWorkspaceRequest } from "@/lib/gervis-snoop/workspace";
import { workspaceReply } from "@/lib/gervis-snoop/session-tools";
import { handleOrderDraft } from "@/lib/voice/order-draft-port";
import { orderNotice } from "@/lib/voice/order-notice";
import { translatorHandoff } from "@/lib/translator/handoff";
import { GervisGlossary } from "./GervisGlossary";
import { AdaptiveVoice } from "./AdaptiveVoice";

type Props = {
  userId: string;
  access: AccountAccess;
  scope: string;
  glossary: boolean;
  local: boolean;
  onPhase: ComponentProps<typeof AdaptiveVoice>["onPhase"];
};
function preference(key: string): VoiceLanguage {
  let lang = navigator.language.slice(0, 2);
  try {
    lang = localStorage.getItem(key) ?? lang;
  } catch {
    /* Private browsing may disable device preferences. */
  }
  return lang === "it" || lang === "en" ? lang : "es";
}
export function AdaptiveSession({ userId, access, scope, glossary, local, onPhase }: Props) {
  const clubId = access.clubId!;
  const owner = voiceOwner(userId, clubId);
  const key = "snoop:adaptive:language:" + owner;
  const [language, setLanguage] = useState(() => preference(key));
  const memory = useRef(initialState(language));
  const [saved, setSaved] = useState(() => {
    try {
      return !!localStorage.getItem(key);
    } catch {
      return false;
    }
  });
  const last = useRef<Record<string, Record<string, string>>>({});
  const generation = useRef(0);
  useEffect(
    () => () => {
      generation.current++;
      last.current = {};
    },
    [],
  );
  const navigate = useNavigate();
  const request = useServerFn(adaptiveTurn);
  const onTurn: ComponentProps<typeof AdaptiveVoice>["onTurn"] = async ({
    text,
    audio,
    signal,
    localOnly,
  }) => {
    const turn = ++generation.current;
    let path = location.pathname;
    const current = () =>
      turn === generation.current &&
      !signal.aborted &&
      !document.hidden &&
      !translatorHandoff.snapshot();
    const check = () => {
      if (!current() || location.pathname !== path) throw Error("STALE");
    };
    let lang = memory.current.language;
    const output: string[] = [];
    try {
      check();
      const view = contextOnScreen(owner, path, memory.current);
      const data = {
        ...view,
        id: crypto.randomUUID(),
        userId,
        clubId,
        text,
        audio,
        aliases: getLocalCatalogAliases(userId, clubId),
      };
      const device = local || localOnly;
      const result: Result = device
        ? onDevice(text ?? "", view.state, access)
        : JSON.parse(await request({ data: JSON.stringify(data), signal }));
      check();
      if (view.selected && view.selected !== contextOnScreen(owner, path, memory.current).selected)
        throw Error("STALE");
      lang = result.state.language;
      const t = (key: Parameters<typeof voiceCopy>[1]) => voiceCopy(lang, key);
      const select = async (to: string) => {
        check();
        // Don't silently unmount a live registration or a cart to answer an unrelated request.
        if (
          to !== path &&
          ["order.draft", "member.form", "product.form", "category.form"].some((k) =>
            applicationPorts.get(owner, k),
          )
        )
          throw Error("DRAFT_BUSY");
        await navigate({ to });
        path = to;
        check();
      };
      const links: string[] = [];
      let silent = false,
        stop = false;
      let advance = true;
      for (const a of result.actions) {
        check();
        if (a.type === "message") {
          output.push(a.text);
          silent ||= !!a.silent;
          if (a.links) links.push(...a.links);
          if (a.clarify) break;
        } else if (a.type === "stop") {
          stop = true;
          break;
        } else if (a.type === "translator") {
          if (!translatorHandoff.open(owner, { source: a.source, target: a.target }, flushSync))
            throw Error("TOOL_UNAVAILABLE");
          silent = true;
          break;
        } else if (a.type === "workspace") {
          let response: unknown;
          await handleWorkspaceRequest(
            { type: "AppWorkspace", id: crypto.randomUUID(), query: a.query },
            owner,
            current,
            (r) => (response = r),
          );
          const reply = workspaceReply.parse(response).result;
          if (reply.status === "unavailable") throw Error("TOOL_UNAVAILABLE");
          if (reply.status === "form")
            output.push(missingFields(lang, reply.data.missing, reply.data.document_check));
          else {
            path = "/soci/" + reply.memberId;
            check();
            output.push(t("opened"));
          }
        } else if (a.type === "order") {
          const reply = await handleOrderDraft(a.request, {
            owner,
            access,
            path: () => location.pathname,
            current,
            navigate: select,
          });
          check();
          output.push(orderNotice(reply.result, lang));
          if (!reply.result.ok) {
            advance = false;
            break;
          }
        } else {
          const p = a.proposal;
          if (p.target && targetPath[p.target] !== path && view.state.filled?.length)
            throw Error("DRAFT_BUSY");
          const applied = await applyDeepgramDraft(p, {
            access,
            owner,
            path: () => location.pathname,
            current,
            navigate: select,
            last: last.current,
            operatorWords: result.words,
            verifyNavigation: true,
            accessControlEnabled: async () => (await getClubAccessControl()).enabled,
          });
          if (applied.proposal.intent === "search" && applied.searchOutcome === "opened")
            path = location.pathname;
          check();
          if (applied.searchOutcome === "multiple") {
            output.push(t("select"));
            break;
          }
          if (applied.skipped.length) {
            output.push(t("protected"));
            break;
          }
          output.push(
            t(
              applied.proposal.intent === "review"
                ? "review"
                : applied.proposal.intent === "stock_draft"
                  ? "preview"
                  : ["navigate", "search", "member_section"].includes(applied.proposal.intent)
                    ? "opened"
                    : "draft",
            ),
          );
        }
      }
      if (turn === generation.current && !signal.aborted) {
        memory.current = stop
          ? initialState(lang)
          : advance
            ? result.state
            : { ...memory.current, language: lang };
        setLanguage(lang);
        if (saved)
          try {
            localStorage.setItem(key, lang);
          } catch {
            setSaved(false);
          }
        if (stop) last.current = {};
      }
      return {
        reply: output.join(" · "),
        language: lang,
        links,
        localOnly: result.localOnly,
        silent,
        stop,
      };
    } catch (error) {
      return { language: lang, reply: issue(lang, error) };
    }
  };
  return (
    <AdaptiveVoice
      {...{ scope, language, onPhase, onTurn }}
      offlineOnly={local}
      onClose={() => {
        generation.current++;
        memory.current = initialState(language);
        last.current = {};
      }}
    >
      <label>
        <input
          type="checkbox"
          checked={saved}
          onChange={(e) => {
            try {
              if (e.target.checked) localStorage.setItem(key, language);
              else localStorage.removeItem(key);
              setSaved(e.target.checked);
            } catch {
              setSaved(false);
            }
          }}
        />
        {line(
          language,
          "Ricorda questa lingua sul dispositivo",
          "Recordar este idioma en el dispositivo",
          "Remember this language on this device",
        )}{" "}
        ({language.toUpperCase()})
      </label>
      <GervisGlossary language={language} remoteEnabled={glossary} />
    </AdaptiveVoice>
  );
}
