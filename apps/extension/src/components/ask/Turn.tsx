import { AI_MODELS, detectQuestionLanguage } from '@twtdash/shared';
import { Check, ChevronDown, Copy, Crown, KeyRound, RotateCcw, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { getLocale, useT } from '@/i18n';
import { useLibrary } from '@/hooks/library';
import { navigate, searchLibrary } from '@/hooks/route';
import { aiReady, type AiErrorCode } from '@/lib/ai-config';
import { answerToClipboard, isSummaryRequest, linkKey, linkKeys, needTopicMessage, noMatchMessage, notSavedMessage, parseMarkdownLite, type PeopleAsked } from '@/lib/ask';
import { fmtRelative, mediaUrl } from '@/lib/format';
import { proPrice } from '@/lib/pricing';
import { fromAuthor } from '@/lib/query';
import type { Settings } from '@/lib/storage';
import type { Bookmark } from '@/lib/types';
import { Avatar } from '../Brand';
import { PostDate } from '../PostDate';
import { Button, cn } from '../ui/primitives';
import { TEXT_LINK } from './Start';
import { Citation, Markdown, postText, type RenderCtx } from './Answer';
import { MAX_MATCHES, type Turn } from './store';

type Numbered = { n: number; b: Bookmark };

/** Under matching posts when AI is off: the easy way first (Pro, with its price), then the free one (their own key). */
function GetAnswers({ settings }: { settings: Settings }) {
  const t = useT();
  // Chose Pro but the licence is missing or lapsed: fix the plan, not the price pitch again.
  const proInactive = settings.ai.provider === 'pro';
  return (
    <section className="mt-8 rounded-xl bg-tile p-5">
      <h3 className="text-section text-fg">{proInactive ? t('ask.proTitle') : t('ask.aiTitle')}</h3>
      <p className="mt-1 text-[13px] leading-5 text-muted">{proInactive ? t('ask.proBody') : t('ask.aiBody')}</p>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button variant="secondary" size="sm" onClick={() => navigate('#/settings/plan')}>
          {proInactive ? t('settings.goToPlan') : t('ask.tryPro', { price: proPrice().monthly })}
        </Button>
        <Button variant="ghost" size="sm" onClick={() => navigate('#/settings/ai?setup=nvidia')}>
          {t('ask.useFreeKey')}
        </Button>
      </div>
    </section>
  );
}

/** One saved post as a line of the list: its words, then who, when and where its link goes. `n` is its number in the answer; those rows stay text only. */
function PostRow({ n, b, onOpen }: { n?: number; b: Bookmark; onOpen: (id: string) => void }) {
  const [failed, setFailed] = useState(false);
  const picture = n ? undefined : (b.media[0]?.url ?? b.card?.image);
  const domain = b.card?.domain;
  return (
    <li>
      <button type="button" data-id={b.id} onClick={() => onOpen(b.id)} className="group -mx-3 flex w-[calc(100%+24px)] min-w-0 items-start gap-4 rounded-lg px-3 py-2.5 text-left transition-colors duration-150 hover:bg-hover active:bg-active">
        {n ? <span className="-mr-1 w-5 shrink-0 text-right text-[13px] leading-[22px] text-muted tabular-nums">{n}</span> : null}
        <span className="min-w-0 flex-1">
          <span dir="auto" className={cn('line-clamp-2 text-fg', n ? 'text-[13px] leading-[22px]' : 'text-body')}>
            {postText(b)}
          </span>
          <span className="mt-1 flex min-w-0 items-center gap-1.5 text-[12px] text-muted">
            <Avatar src={b.author.avatar} name={b.author.name} handle={b.author.handle} size={16} />
            <span className="truncate">{b.author.name || b.author.handle}</span>
            <span className="shrink-0 tabular-nums">
              · <PostDate b={b} />
            </span>
            {domain ? <span className="max-w-[45%] shrink-0 truncate">· {domain}</span> : null}
          </span>
        </span>
        {picture && !failed ? (
          <img src={mediaUrl(picture, 'small')} alt="" width={72} height={54} loading="lazy" decoding="async" onError={() => setFailed(true)} className="mt-[3px] h-[54px] w-[72px] shrink-0 rounded-md bg-tile object-cover" />
        ) : null}
      </button>
    </li>
  );
}

function Working({ turn }: { turn: Turn }) {
  const t = useT();
  const lib = useLibrary();
  return (
    <div>
      <p role="status" className="flex min-h-6 items-center gap-2 text-[13px] text-muted">
        <Search aria-hidden className="size-3.5" />
        {turn.status === 'searching' ? t('ask.searching', { count: lib.counts.total }) : t('ask.reading', { count: turn.retry?.reading ?? turn.contextIds.length })}
      </p>
      {/* On a retry the previous answer stays in view instead. */}
      {turn.retry ? null : (
        <div aria-hidden className="mt-4 space-y-3">
          <div className="skeleton h-3.5 w-[92%] rounded" />
          <div className="skeleton h-3.5 w-[78%] rounded" />
          <div className="skeleton h-3.5 w-[56%] rounded" />
        </div>
      )}
    </div>
  );
}

/** The way out of an error only the user can fix. */
function FixButton({ code }: { code?: AiErrorCode }) {
  const t = useT();
  return code === 'auth' || code === 'config' ? (
    <Button size="sm" variant="ghost" onClick={() => navigate('#/settings/ai')}>
      <KeyRound /> {t('ask.openAiSettings')}
    </Button>
  ) : code === 'license' ? (
    <Button size="sm" variant="ghost" onClick={() => navigate('#/settings/plan')}>
      <Crown /> {t('ask.checkPlan')}
    </Button>
  ) : null;
}

/** Under an answer whose retry came to nothing. */
function RetryFailed({ retry }: { retry: NonNullable<Turn['retry']> }) {
  const t = useT();
  const why = retry.errorKey ? t(retry.errorKey, retry.errorVars) : retry.error;
  return (
    <div role="alert" className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl bg-tile px-4 py-3">
      <p className="min-w-[200px] flex-1 text-[13px] leading-5 text-fg-2">
        <span className="font-medium text-fg">{t('ask.retryFailed')}</span> {why}
      </p>
      <FixButton code={retry.errorCode} />
    </div>
  );
}

function Failed({ turn, onRetry }: { turn: Turn; onRetry: () => void }) {
  const t = useT();
  return (
    <div role="alert">
      <p className="text-body text-fg">{turn.errorKey ? t(turn.errorKey, turn.errorVars) : turn.error}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={onRetry}>
          <RotateCcw /> {t('ask.tryAgain')}
        </Button>
        <FixButton code={turn.errorCode} />
      </div>
    </div>
  );
}

function CopyButton({ text }: { text: string }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  return (
    <Button
      size="xs"
      variant="ghost"
      className="text-muted"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 1600);
        } catch {
          toast.error(t('ask.copyFailed'));
        }
      }}
    >
      {copied ? <Check /> : <Copy />} {copied ? t('ask.copied') : t('ask.copy')}
    </Button>
  );
}

/** The posts behind the answer, numbered as in the text. */
function Sources({ cited, uncited, onOpen }: { cited: Numbered[]; uncited: Numbered[]; onOpen: (id: string) => void }) {
  const t = useT();
  const [all, setAll] = useState(false);
  const [others, setOthers] = useState(false);
  if (!cited.length && !uncited.length) return null;
  const shown = all ? cited : cited.slice(0, 4);
  return (
    <div className="mt-6">
      {cited.length ? (
        <>
          <h3 className="mb-1 text-[13px] font-medium text-muted">{t('ask.sources')}</h3>
          <ul>
            {shown.map(({ n, b }) => (
              <PostRow key={b.id} n={n} b={b} onOpen={onOpen} />
            ))}
          </ul>
          {cited.length > 4 ? (
            <Button size="xs" variant="ghost" className="mt-1 -ml-2.5 text-muted" onClick={() => setAll((v) => !v)}>
              {all ? t('sidebar.showFewer') : t('ask.showAllSources', { count: cited.length })}
            </Button>
          ) : null}
        </>
      ) : null}
      {uncited.length ? (
        <>
          <Button size="xs" variant="ghost" className="mt-1 -ml-2.5 text-muted" onClick={() => setOthers((v) => !v)} aria-expanded={others}>
            {cited.length ? t('ask.alsoRead', { count: uncited.length }) : t('ask.read', { count: uncited.length })}
            <ChevronDown className={cn('!size-3.5 transition-transform duration-150', others && 'rotate-180')} />
          </Button>
          {others ? (
            <ul className="mt-1 animate-fade-in">
              {uncited.map(({ n, b }) => (
                <PostRow key={b.id} n={n} b={b} onOpen={onOpen} />
              ))}
            </ul>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

/** "a, @b": the strings bring the first @ themselves. */
export const handleList = (handles: string[]) => handles.join(', @');

/** Of the people asked for, whose posts were not saved, and what those who were have nothing of. */
export function peopleNotes(t: ReturnType<typeof useT>, people: PeopleAsked | undefined): { missing?: string; nothing?: string } {
  if (!people) return {};
  return {
    missing: people.missing.length ? t('ask.personNotSaved', { handle: handleList(people.missing) }) : undefined,
    nothing: people.nothing && t(people.nothing === 'time' ? 'ask.personNotThen' : 'ask.personNothing', { handle: handleList(people.saved) }),
  };
}

/** Said when there is no post to show. No AI is answering here, so it is in the language of the screen (an English one still mirrors a Hindi or Hinglish question). */
function nothingFound(t: ReturnType<typeof useT>, { question, people, needsTopic }: Turn) {
  const english = getLocale() === 'en';
  const language = detectQuestionLanguage(question);
  if (people && !people.saved.length) return english ? notSavedMessage(language, handleList(people.missing)) : peopleNotes(t, people).missing;
  if (needsTopic) return english ? needTopicMessage(language) : t('ask.needTopic');
  return english ? noMatchMessage(language) : t('ask.noMatch');
}

const FIRST_MATCHES = 8;

/** Answers without AI: the best matches, and the rest of them right here. (The library's search needs every word, so it would show others.) */
function Matches({ matches, turn, settings, onOpen }: { matches: Bookmark[]; turn: Turn; settings: Settings; onOpen: (id: string) => void }) {
  const t = useT();
  const { nothing } = peopleNotes(t, turn.people);
  const summary = isSummaryRequest(turn.question);
  const sentence = nothing ?? (summary ? t('ask.summaryPosts') : undefined);
  const [all, setAll] = useState(false);
  const more = matches.length > FIRST_MATCHES;
  // A full list may leave posts out: it gives no total, and for one person points to all of theirs in the library.
  const full = matches.length >= MAX_MATCHES;
  const author = full && turn.people?.saved.length === 1 ? turn.people.saved[0] : undefined;
  return (
    <>
      <div className="mb-1 text-[13px] leading-5 text-muted">
        <h3 className="inline">{sentence ?? (turn.weak ? t('ask.matchesWeak') : t('ask.matchesIntro'))}</h3>
        {/* After a whole sentence the count reads as an afterthought; "Show all" has it. */}
        {more && !sentence && !full ? <span className="tabular-nums"> · {t('ask.found', { count: matches.length })}</span> : null}
        {summary && !nothing && !aiReady(settings) ? (
          <>
            {' '}
            <button type="button" onClick={() => navigate('#/settings/ai')} className={TEXT_LINK}>
              {t('ask.turnOnAi')}
            </button>
          </>
        ) : null}
      </div>
      <ul>
        {(all ? matches : matches.slice(0, FIRST_MATCHES)).map((b) => (
          <PostRow key={b.id} b={b} onOpen={onOpen} />
        ))}
      </ul>
      {more ? (
        <Button size="sm" variant="ghost" className="mt-1 -ml-3" aria-expanded={all} onClick={() => setAll((v) => !v)}>
          {all ? t('sidebar.showFewer') : t('ask.showAll', { count: matches.length })}
        </Button>
      ) : null}
      {author ? (
        <Button size="sm" variant="ghost" className="mt-1" onClick={() => searchLibrary(fromAuthor(author))}>
          {t('detail.moreFrom', { handle: author })}
        </Button>
      ) : null}
    </>
  );
}

/**
 * The last turn fills what is left of the screen, so a new question lands right under the page bar with nothing
 * empty to scroll past: the bar and the 24px under it (TURN_GAP in the view), the list's own 40px below, the docked
 * field as tall as it is (--ask-dock, set by the view; 98px until measured), the phone's tab bar.
 */
const LAST_TURN = 'min-h-[calc(100dvh-var(--spacing-under-bar)-64px-var(--ask-dock,98px)-var(--sheet-gap)-var(--tab-bar-h))]';

/** A question and what came back. `offer`: say here how to get written answers. */
export function TurnView({ turn, settings, last, offer, onRetry, onOpen }: { turn: Turn; settings: Settings; last: boolean; offer: boolean; onRetry: (t: Turn) => void; onOpen: (id: string) => void }) {
  const t = useT();
  const { byId } = useLibrary();
  const streaming = turn.status === 'streaming';
  const links = useMemo(() => linkKeys(turn.contextIds.map((id) => byId.get(id)).filter((b): b is Bookmark => !!b)), [turn.contextIds, byId]);
  const blocks = useMemo(() => parseMarkdownLite(turn.answer, { maxCite: turn.contextIds.length, streaming }), [turn.answer, turn.contextIds.length, streaming]);
  const ctx: RenderCtx = useMemo(
    () => ({
      cite: (n) => <Citation n={n} b={byId.get(turn.contextIds[n - 1] ?? '')} onOpen={onOpen} />,
      allowLink: (href) => links.has(linkKey(href) ?? ''),
    }),
    [byId, turn.contextIds, links, onOpen],
  );
  const numbered = turn.contextIds.map((id, i) => ({ n: i + 1, b: byId.get(id) })).filter((x): x is Numbered => !!x.b);
  // In the order the answer cites them.
  const cited = turn.citedIds.map((id) => numbered.find((x) => x.b.id === id)).filter((x): x is Numbered => !!x);
  const uncited = numbered.filter((x) => !turn.citedIds.includes(x.b.id));
  const matches = turn.matchIds.map((id) => byId.get(id)).filter((b): b is Bookmark => !!b);
  const working = turn.status === 'searching' || turn.status === 'thinking';
  const finished = turn.status === 'done' || turn.status === 'stopped';

  // transition-none: under reduced motion every change of size is a very short transition, and the view would measure this turn before it ends.
  return (
    <article id={`turn-${turn.id}`} data-turn={turn.status} className={cn('transition-none', last && LAST_TURN)}>
      <h2 dir="auto" className="text-[19px] leading-[28px] font-semibold tracking-[-0.014em] break-words whitespace-pre-wrap text-fg">
        {turn.question}
      </h2>
      {turn.restoredAt ? <p className="mt-1 text-[12px] text-muted">{t('ask.savedAnswer', { when: fmtRelative(turn.restoredAt) })}</p> : null}

      <div className="mt-4">
        {turn.windowEmpty && turn.status !== 'searching' ? <p className="mb-3 text-[13px] leading-5 text-muted">{t('ask.windowEmpty')}</p> : null}

        {/* With nobody else to show, this is the whole answer, said below. */}
        {turn.people?.saved.length && turn.people.missing.length ? <p className="mb-3 text-[13px] leading-5 text-muted">{peopleNotes(t, turn.people).missing}</p> : null}

        {working ? <Working turn={turn} /> : turn.retry?.failed ? <RetryFailed retry={turn.retry} /> : null}

        {working && !turn.retry ? null : turn.status === 'error' ? (
          <Failed turn={turn} onRetry={() => onRetry(turn)} />
        ) : turn.mode === 'matches' ? (
          <>
            {matches.length ? (
              <Matches matches={matches} turn={turn} settings={settings} onOpen={onOpen} />
            ) : (
              <p dir="auto" className="text-body text-fg-2">
                {nothingFound(t, turn)}
              </p>
            )}
            {offer ? <GetAnswers settings={settings} /> : null}
          </>
        ) : (
          <div className={cn('text-[15px] leading-[26px] text-fg', working && 'mt-4')}>
            <Markdown blocks={blocks} ctx={ctx} streaming={streaming} />
            {turn.status === 'stopped' ? <p className="mt-3 text-[13px] leading-5 text-muted">{t('ask.stopped')}</p> : null}
            {turn.interrupted && !working ? (
              <div role="alert" className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl bg-tile py-3 pr-3 pl-4">
                <p className="min-w-[200px] flex-1 text-[13px] leading-5 text-fg-2">{t('ask.interrupted')}</p>
                <Button size="sm" variant="secondary" onClick={() => onRetry(turn)}>
                  <RotateCcw /> {t('ask.tryAgain')}
                </Button>
              </div>
            ) : turn.truncated ? (
              <p className="mt-3 text-[13px] leading-5 text-muted">{t('ask.truncated')}</p>
            ) : null}
          </div>
        )}

        {finished && turn.mode === 'ai' ? (
          <>
            <div className="mt-3 -ml-2.5 flex flex-wrap items-center gap-0.5">
              {turn.answer ? <CopyButton text={answerToClipboard(turn.answer, cited, t('ask.sources'))} /> : null}
              {turn.interrupted ? null : (
                <Button size="xs" variant="ghost" className="text-muted" onClick={() => onRetry(turn)}>
                  <RotateCcw /> {turn.restoredAt ? t('ask.askAgain') : t('ask.retry')}
                </Button>
              )}
              {turn.model ? <span className="ml-auto truncate pl-2 text-[12px] text-muted">{AI_MODELS.find((m) => m.id === turn.model)?.label ?? turn.model}</span> : null}
            </div>
            <Sources cited={cited} uncited={uncited} onOpen={onOpen} />
          </>
        ) : null}
      </div>
    </article>
  );
}
