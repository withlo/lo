// The review feature in main: the submit dialog's summary, kept through the comments feature's
// drafts; and submitting your review, in its turn among the comments feature's writes to the pull
// request (`./submitter.ts`). When GitHub's answer is lost, your latest reviews are read afresh
// (`YourReviews`) to find out whether it was submitted, with GitHub's clock as that answer gives
// it, and again when the reader asks. Where what the merge needs doesn't show an approval of yours,
// your latest verdicts are read (`YourVerdicts`) to find out whether it was dismissed. Other features
// approve the same way, through `review.submissions`, as approve and ship does before it merges.

import { PullRef, YourReviewsDocument, YourVerdictsDocument } from '@lo/github';

import { defineFeature } from '../../../main/features.ts';
import { provides } from '../../../main/services.ts';
import { github } from '../../accounts/service.ts';
import { drafts, reviews } from '../../comments/service.ts';
import { openAgain, tabs } from '../../tab/service.ts';
import { contract } from '../contract.ts';
import { submissions, type Submissions } from '../service.ts';
import { PressedStore } from './pressed.ts';
import { TakenStore } from './taken.ts';
import { type ReviewNode, Submitter } from './submitter.ts';

const log = (line: string) => console.error(`review: ${line}`);

let submitter: Submitter | undefined;
const stops: (() => void)[] = [];
/** Who hears that what an approval would take with it, or whether one was given, changed. */
const changeHeard = new Set<Parameters<Submissions['onChange']>[0]>();

/** Says so to each of {@link changeHeard}. */
function changed(pull: PullRef, login: string): void {
  for (const heard of changeHeard) heard(pull, login);
}

/** What `start` made, for a handler: the window asks nothing before main has started. */
function started(): Submitter {
  if (submitter === undefined) throw new Error('The review feature hasn’t started.');
  return submitter;
}

export default defineFeature(contract, {
  uses: [github, tabs, reviews, drafts],
  provide: () => [
    provides(submissions, {
      summary: (id) => submitter?.summaryOf(id) ?? 'none',
      uploading: (id) => submitter?.uploading(id),
      onChange(heard) {
        changeHeard.add(heard);
        return () => changeHeard.delete(heard);
      },
      verdict: (login, pull, read) => submitter?.verdict(login, pull, read),
      requested: (login, pull, since) => submitter?.requested(login, pull, since) ?? false,
      stands: (...asking) => submitter?.stands(...asking) ?? false,
      onItsWay: (login, pull) => submitter?.onItsWay(login, pull),
      unsure: (login, pull) => submitter?.unsure(login, pull) ?? false,
      approve: (...asking) => started().approve(...asking),
      settled: (login, pull) => started().settled(login, pull),
      look: (login, pull) => submitter?.look(login, pull) ?? false,
    }),
  ],
  handlers: {
    dialog: ({ id, opens }) => started().dialog(id, opens),
    names({ id, on }, { use }) {
      use(tabs).stay(id, on);
    },
    draft({ id, as, text }) {
      started().draft(id, as, text);
    },
    kept: ({ id, as }) => started().kept(id, as),
    submit: ({ id, as, on, event, body, ...pressed }, { use }, { page }) =>
      started().keeping(id, as, body, () =>
        use(tabs).sending(
          id,
          as,
          () => started().submit(id, on, event, body, { ...pressed, page }),
          () => submitter?.waitingOn(id),
        ),
      ),
    takeBack: ({ id }) => started().takeBack(id),
    check: ({ id }) => started().check(id),
    unsaid: () => started().unsaid(),
    openAgain: ({ pull: { owner, repo, number }, as }, { use }) =>
      openAgain(use(tabs), { login: as, pull: new PullRef(owner, repo, number) }),
  },
  start({ use, publish, database }) {
    const service = use(tabs);
    const made = new Submitter({
      view: (id) => service.pull(id),
      written: (id, login) => service.written(id, login),
      poller: (login) => use(github).poller(login),
      reviews: use(reviews),
      drafts: use(drafts),
      pressed: new PressedStore(database),
      taken: new TakenStore(database),
      async readReviews(login, pull) {
        const poller = await use(github).poller(login);
        const { owner, name } = pull.repo;
        const read = await poller.readOnce(async (client) => ({
          data: await client.graphql(YourReviewsDocument, {
            owner,
            name,
            number: pull.number,
            login,
          }),
          ahead: client.githubAhead(),
        }));
        const nodes = read.data.repository?.pullRequest?.reviews?.nodes ?? [];
        return {
          reviews: nodes.flatMap((node): ReviewNode[] =>
            node
              ? [
                  {
                    id: node.id,
                    state: node.state,
                    body: node.body,
                    submittedAt: node.submittedAt,
                    commit: node.commit?.oid ?? null,
                  },
                ]
              : [],
          ),
          ahead: read.ahead,
        };
      },
      async readVerdicts(login, pull) {
        const poller = await use(github).poller(login);
        const { owner, name } = pull.repo;
        const variables = { owner, name, number: pull.number, login };
        const read = await poller.readOnce((client) =>
          client.graphql(YourVerdictsDocument, variables),
        );
        return (read.repository?.pullRequest?.reviews?.nodes ?? []).flatMap((node) => node ?? []);
      },
      publish: (submission) => publish('submitted', submission),
      summaryChanged: changed,
      approvalChanged: changed,
      refused: () => publish('refused', {}),
      front: () => service.list().active,
      log,
    });
    submitter = made;
    stops.push(
      service.onPull((id) => made.follow(id)),
      use(github).onEvent((event) => {
        if (event.kind === 'removed') made.forget(event.login);
      }),
    );
    // Once every feature has started, the comments' drafts among them: a review pressed before Lo
    // quit that never settled is taken up.
    queueMicrotask(() => {
      if (submitter !== made) return;
      made.resume();
      for (const tab of service.list().tabs) if (tab.kind === 'pull') made.follow(tab.id);
    });
  },
  stop() {
    for (const stop of stops.splice(0)) stop();
    submitter?.stop();
    submitter = undefined;
  },
});
