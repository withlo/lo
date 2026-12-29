/** Internal type. DO NOT USE DIRECTLY. */
type Exact<T extends { [key: string]: unknown }> = { [K in keyof T]: T[K] };
/** Internal type. DO NOT USE DIRECTLY. */
export type Incremental<T> = T | { [P in keyof T]?: P extends ' $fragmentName' | '__typename' ? T[P] : never };
import type { DocumentTypeDecoration } from '@graphql-typed-document-node/core';
/** The possible states for a check suite or run conclusion. */
export type CheckConclusionState =
  /** The check suite or run requires action. */
  | 'ACTION_REQUIRED'
  /** The check suite or run has been cancelled. */
  | 'CANCELLED'
  /** The check suite or run has failed. */
  | 'FAILURE'
  /** The check suite or run was neutral. */
  | 'NEUTRAL'
  /** The check suite or run was skipped. */
  | 'SKIPPED'
  /** The check suite or run was marked stale by GitHub. Only GitHub can use this conclusion. */
  | 'STALE'
  /** The check suite or run has failed at startup. */
  | 'STARTUP_FAILURE'
  /** The check suite or run has succeeded. */
  | 'SUCCESS'
  /** The check suite or run has timed out. */
  | 'TIMED_OUT';

/** The possible states of a check run in a status rollup. */
export type CheckRunState =
  /** The check run requires action. */
  | 'ACTION_REQUIRED'
  /** The check run has been cancelled. */
  | 'CANCELLED'
  /** The check run has been completed. */
  | 'COMPLETED'
  /** The check run has failed. */
  | 'FAILURE'
  /** The check run is in progress. */
  | 'IN_PROGRESS'
  /** The check run was neutral. */
  | 'NEUTRAL'
  /** The check run is in pending state. */
  | 'PENDING'
  /** The check run has been queued. */
  | 'QUEUED'
  /** The check run was skipped. */
  | 'SKIPPED'
  /** The check run was marked stale by GitHub. Only GitHub can use this conclusion. */
  | 'STALE'
  /** The check run has failed at startup. */
  | 'STARTUP_FAILURE'
  /** The check run has succeeded. */
  | 'SUCCESS'
  /** The check run has timed out. */
  | 'TIMED_OUT'
  /** The check run is in waiting state. */
  | 'WAITING';

/** The possible states for a check suite or run status. */
export type CheckStatusState =
  /** The check suite or run has been completed. */
  | 'COMPLETED'
  /** The check suite or run is in progress. */
  | 'IN_PROGRESS'
  /** The check suite or run is in pending state. */
  | 'PENDING'
  /** The check suite or run has been queued. */
  | 'QUEUED'
  /** The check suite or run has been requested. */
  | 'REQUESTED'
  /** The check suite or run is in waiting state. */
  | 'WAITING';

/** The possible errors that will prevent a user from updating a comment. */
export type CommentCannotUpdateReason =
  /** Unable to create comment because repository is archived. */
  | 'ARCHIVED'
  /** You cannot update this comment */
  | 'DENIED'
  /** You must be the author or have write access to this repository to update this comment. */
  | 'INSUFFICIENT_ACCESS'
  /** Unable to create comment because issue is locked. */
  | 'LOCKED'
  /** You must be logged in to update this comment. */
  | 'LOGIN_REQUIRED'
  /** Repository is under maintenance. */
  | 'MAINTENANCE'
  /** At least one email address must be verified to update this comment. */
  | 'VERIFIED_EMAIL_REQUIRED';

/** The possible states for a deployment status. */
export type DeploymentStatusState =
  /** The deployment experienced an error. */
  | 'ERROR'
  /** The deployment has failed. */
  | 'FAILURE'
  /** The deployment is inactive. */
  | 'INACTIVE'
  /** The deployment is in progress. */
  | 'IN_PROGRESS'
  /** The deployment is pending. */
  | 'PENDING'
  /** The deployment is queued */
  | 'QUEUED'
  /** The deployment was successful. */
  | 'SUCCESS'
  /** The deployment is waiting. */
  | 'WAITING';

/** The possible sides of a diff. */
export type DiffSide =
  /** The left side of the diff. */
  | 'LEFT'
  /** The right side of the diff. */
  | 'RIGHT';

/** Specifies a review comment thread to be left with a Pull Request Review. */
export type DraftPullRequestReviewThread = {
  /** Body of the comment to leave. */
  body: string;
  /**
   * The line of the blob to which the thread refers. The end of the line range for
   * multi-line comments. Required if not using positioning.
   */
  line: number | null | undefined;
  /** Path to the file being commented on. Required if not using positioning. */
  path: string | null | undefined;
  /** The side of the diff on which the line resides. For multi-line comments, this is the side for the end of the line range. */
  side: DiffSide | null | undefined;
  /** The first line of the range to which the comment refers. */
  startLine: number | null | undefined;
  /** The side of the diff on which the start line resides. */
  startSide: DiffSide | null | undefined;
};

/** The possible viewed states of a file . */
export type FileViewedState =
  /** The file has new changes since last viewed. */
  | 'DISMISSED'
  /** The file has not been marked as viewed. */
  | 'UNVIEWED'
  /** The file has been marked as viewed. */
  | 'VIEWED';

/** The possible states for a merge queue entry. */
export type MergeQueueEntryState =
  /** The entry is currently waiting for checks to pass. */
  | 'AWAITING_CHECKS'
  /** The entry is currently locked. */
  | 'LOCKED'
  /** The entry is currently mergeable. */
  | 'MERGEABLE'
  /** The entry is currently queued. */
  | 'QUEUED'
  /** The entry is currently unmergeable. */
  | 'UNMERGEABLE';

/** The possible merging strategies for a merge queue. */
export type MergeQueueMergingStrategy =
  /** Entries only allowed to merge if they are passing. */
  | 'ALLGREEN'
  /** Failing Entires are allowed to merge if they are with a passing entry. */
  | 'HEADGREEN';

/** Detailed status information about a pull request merge. */
export type MergeStateStatus =
  /** The head ref is out of date. */
  | 'BEHIND'
  /** The merge is blocked. */
  | 'BLOCKED'
  /** Mergeable and passing commit status. */
  | 'CLEAN'
  /** The merge commit cannot be cleanly created. */
  | 'DIRTY'
  /** The merge is blocked due to the pull request being a draft. */
  | 'DRAFT'
  /** Mergeable with passing commit status and pre-receive hooks. */
  | 'HAS_HOOKS'
  /** The state cannot currently be determined. */
  | 'UNKNOWN'
  /** Mergeable with non-passing commit status. */
  | 'UNSTABLE';

/** Whether or not a PullRequest can be merged. */
export type MergeableState =
  /** The pull request cannot be merged due to merge conflicts. */
  | 'CONFLICTING'
  /** The pull request can be merged. */
  | 'MERGEABLE'
  /** The mergeability of the pull request is still being calculated. */
  | 'UNKNOWN';

/** Represents available types of methods to use when merging a pull request. */
export type PullRequestMergeMethod =
  /** Add all commits from the head branch to the base branch with a merge commit. */
  | 'MERGE'
  /** Add all commits from the head branch onto the base branch individually. */
  | 'REBASE'
  /** Combine all commits from the head branch into a single commit in the base branch. */
  | 'SQUASH';

/** The possible states of a pull request review comment. */
export type PullRequestReviewCommentState =
  /** A comment that is part of a pending review */
  | 'PENDING'
  /** A comment that is part of a submitted review */
  | 'SUBMITTED';

/** The review status of a pull request. */
export type PullRequestReviewDecision =
  /** The pull request has received an approving review. */
  | 'APPROVED'
  /** Changes have been requested on the pull request. */
  | 'CHANGES_REQUESTED'
  /** A review is required before the pull request can be merged. */
  | 'REVIEW_REQUIRED';

/** The possible events to perform on a pull request review. */
export type PullRequestReviewEvent =
  /** Submit feedback and approve merging these changes. */
  | 'APPROVE'
  /** Submit general feedback without explicit approval. */
  | 'COMMENT'
  /** Dismiss review so it now longer effects merging. */
  | 'DISMISS'
  /** Submit feedback that must be addressed before merging. */
  | 'REQUEST_CHANGES';

/** The possible states of a pull request review. */
export type PullRequestReviewState =
  /** A review allowing the pull request to merge. */
  | 'APPROVED'
  /** A review blocking the pull request from merging. */
  | 'CHANGES_REQUESTED'
  /** An informational review. */
  | 'COMMENTED'
  /** A review that has been dismissed. */
  | 'DISMISSED'
  /** A review that has not yet been submitted. */
  | 'PENDING';

/** The possible subject types of a pull request review comment. */
export type PullRequestReviewThreadSubjectType =
  /** A comment that has been made against the file of a pull request */
  | 'FILE'
  /** A comment that has been made against the line of a pull request */
  | 'LINE';

/** The possible states of a pull request. */
export type PullRequestState =
  /** A pull request that has been closed without being merged. */
  | 'CLOSED'
  /** A pull request that has been closed by being merged. */
  | 'MERGED'
  /** A pull request that is still open. */
  | 'OPEN';

/** The access level to a repository */
export type RepositoryPermission =
  /**
   * Can read, clone, and push to this repository. Can also manage issues, pull
   * requests, and repository settings, including adding collaborators
   */
  | 'ADMIN'
  /** Can read, clone, and push to this repository. They can also manage issues, pull requests, and some repository settings */
  | 'MAINTAIN'
  /** Can read and clone this repository. Can also moderate and edit issues and manage pull requests without write access */
  | 'MODERATE'
  /** Can read and clone this repository. Can also open and comment on issues and pull requests */
  | 'READ'
  /** Can read and clone this repository. Can also manage issues and pull requests */
  | 'TRIAGE'
  /** Can read and clone this repository. Can also moderate and edit issues and manage pull requests without write access */
  | 'TRIAGE_PLUS'
  /** Can read, clone, and push to this repository. Can also manage issues and pull requests */
  | 'WRITE';

/** The rule types supported in rulesets */
export type RepositoryRuleType =
  /** Authorization */
  | 'AUTHORIZATION'
  /** Branch name pattern */
  | 'BRANCH_NAME_PATTERN'
  /**
   * Enforce minimum line coverage thresholds on pull requests. This rule evaluates
   * uploaded coverage data but does not wait for coverage uploads. To ensure
   * coverage is evaluated before merging, make each status check associated with a
   * coverage upload a required status check.
   */
  | 'CODE_COVERAGE'
  /**
   * Choose which severity levels of code quality results should block pull request
   * merges. When configured, a code quality analysis must be done on the pull
   * request before the changes can be merged.
   */
  | 'CODE_QUALITY'
  /**
   * Choose which tools must provide code scanning results before the reference is
   * updated. When configured, code scanning must be enabled and have results for
   * both the commit and the reference being updated.
   */
  | 'CODE_SCANNING'
  /** Committer email pattern */
  | 'COMMITTER_EMAIL_PATTERN'
  /** Commit author email pattern */
  | 'COMMIT_AUTHOR_EMAIL_PATTERN'
  /** Commit message pattern */
  | 'COMMIT_MESSAGE_PATTERN'
  /**
   * Request Copilot code review for new pull requests automatically if the author
   * has access to Copilot code review and AI credits.
   */
  | 'COPILOT_CODE_REVIEW'
  /** Only allow users with bypass permission to create matching refs. */
  | 'CREATION'
  /** Only allow users with bypass permissions to delete matching refs. */
  | 'DELETION'
  /** Prevent commits that include files with specified file extensions from being pushed to the commit graph. */
  | 'FILE_EXTENSION_RESTRICTION'
  /**
   * Prevent commits that include changes in specified file and folder paths from
   * being pushed to the commit graph. This includes absolute paths that contain file names.
   */
  | 'FILE_PATH_RESTRICTION'
  /** Enforce any added or changed dependencies to comply with the organization's license policy. */
  | 'LICENSE_COMPLIANCE_SCANNING'
  /** Branch is read-only. Users cannot push to the branch. */
  | 'LOCK_BRANCH'
  /** Prevent commits that include file paths that exceed the specified character limit from being pushed to the commit graph. */
  | 'MAX_FILE_PATH_LENGTH'
  /** Prevent commits with individual files that exceed the specified limit from being pushed to the commit graph. */
  | 'MAX_FILE_SIZE'
  /** Max ref updates */
  | 'MAX_REF_UPDATES'
  /** Merges must be performed via a merge queue. */
  | 'MERGE_QUEUE'
  /** Merge queue locked ref */
  | 'MERGE_QUEUE_LOCKED_REF'
  /** Prevent users with push access from force pushing to refs. */
  | 'NON_FAST_FORWARD'
  /** Require all commits be made to a non-target branch and submitted via a pull request before they can be merged. */
  | 'PULL_REQUEST'
  /** Choose which environments must be successfully deployed to before refs can be pushed into a ref that matches this rule. */
  | 'REQUIRED_DEPLOYMENTS'
  /** Prevent merge commits from being pushed to matching refs. */
  | 'REQUIRED_LINEAR_HISTORY'
  /**
   * When enabled, all conversations on code must be resolved before a pull request
   * can be merged into a branch that matches this rule.
   */
  | 'REQUIRED_REVIEW_THREAD_RESOLUTION'
  /** Commits pushed to matching refs must have verified signatures. */
  | 'REQUIRED_SIGNATURES'
  /**
   * Choose which status checks must pass before the ref is updated. When enabled,
   * commits must first be pushed to another ref where the checks pass.
   */
  | 'REQUIRED_STATUS_CHECKS'
  /**
   * Require all commits be made to a non-target branch and submitted via a pull
   * request and required workflow checks to pass before they can be merged.
   */
  | 'REQUIRED_WORKFLOW_STATUS_CHECKS'
  /** Secret scanning */
  | 'SECRET_SCANNING'
  /** Tag */
  | 'TAG'
  /** Tag name pattern */
  | 'TAG_NAME_PATTERN'
  /** Only allow users with bypass permission to update matching refs. */
  | 'UPDATE'
  /** Require all changes made to a targeted branch to pass the specified workflows before they can be merged. */
  | 'WORKFLOWS'
  /** Workflow files cannot be modified. */
  | 'WORKFLOW_UPDATES';

/** The level of enforcement for a rule or ruleset. */
export type RuleEnforcement =
  /** Rules will be enforced */
  | 'ACTIVE'
  /** Do not evaluate or enforce rules */
  | 'DISABLED'
  /**
   * Allow admins to test rules before enforcing them. Admins can view insights on
   * the Rule Insights page (`evaluate` is only available with GitHub Enterprise).
   */
  | 'EVALUATE';

/** The possible default commit messages for squash merges. */
export type SquashMergeCommitMessage =
  /** Default to a blank commit message. */
  | 'BLANK'
  /** Default to the branch's commit messages. */
  | 'COMMIT_MESSAGES'
  /** Default to the pull request's body. */
  | 'PR_BODY';

/** The possible default commit titles for squash merges. */
export type SquashMergeCommitTitle =
  /** Default to the commit's title (if only one commit) or the pull request's title (when more than one commit). */
  | 'COMMIT_OR_PR_TITLE'
  /** Default to the pull request's title. */
  | 'PR_TITLE';

/** The possible commit status states. */
export type StatusState =
  /** Status is errored. */
  | 'ERROR'
  /** Status is expected. */
  | 'EXPECTED'
  /** Status is failing. */
  | 'FAILURE'
  /** Status is pending. */
  | 'PENDING'
  /** Status is successful. */
  | 'SUCCESS';

export type AddCommentMutationVariables = Exact<{
  subjectId: string;
  body: string;
}>;


export type AddCommentMutation = { addComment: { commentEdge: { node: { id: string } | null } | null, now: { node: { id: string, body: string, createdAt: string, lastEditedAt: string | null, url: string, isMinimized: boolean, minimizedReason: string | null, viewerCanUpdate: boolean, viewerCanDelete: boolean, author:
          | { __typename: 'Bot', login: string }
          | { __typename: 'EnterpriseUserAccount', login: string }
          | { __typename: 'Mannequin', login: string }
          | { __typename: 'Organization', login: string }
          | { __typename: 'User', login: string }
         | null } | null } | null } | null };

export type AddPullRequestReviewMutationVariables = Exact<{
  pullRequestId: string;
  commitOID: string;
  event: PullRequestReviewEvent | null | undefined;
  body: string | null | undefined;
  threads: Array<DraftPullRequestReviewThread> | DraftPullRequestReviewThread | null | undefined;
}>;


export type AddPullRequestReviewMutation = { addPullRequestReview: { pullRequestReview: { id: string, state: PullRequestReviewState, comments: { nodes: Array<{ id: string } | null> | null } } | null, now: { id: string, body: string, state: PullRequestReviewState, createdAt: string, submittedAt: string | null, lastEditedAt: string | null, url: string, isMinimized: boolean, pullRequest: { reviewThreads: { nodes: Array<{ id: string, path: string, subjectType: PullRequestReviewThreadSubjectType, diffSide: DiffSide, startDiffSide: DiffSide | null, line: number | null, startLine: number | null, originalLine: number | null, originalStartLine: number | null, isOutdated: boolean, isResolved: boolean, viewerCanReply: boolean, viewerCanResolve: boolean, viewerCanUnresolve: boolean, comments: { totalCount: number, pageInfo: { hasNextPage: boolean, endCursor: string | null }, nodes: Array<{ id: string, body: string, state: PullRequestReviewCommentState, createdAt: string, url: string, isMinimized: boolean, minimizedReason: string | null, viewerCanUpdate: boolean, viewerCanDelete: boolean, author:
                  | { __typename: 'Bot', login: string }
                  | { __typename: 'EnterpriseUserAccount', login: string }
                  | { __typename: 'Mannequin', login: string }
                  | { __typename: 'Organization', login: string }
                  | { __typename: 'User', login: string }
                 | null, commit: { oid: string } | null, originalCommit: { oid: string } | null, pullRequestReview: { id: string } | null } | null> | null } } | null> | null } }, author:
        | { __typename: 'Bot', login: string }
        | { __typename: 'EnterpriseUserAccount', login: string }
        | { __typename: 'Mannequin', login: string }
        | { __typename: 'Organization', login: string }
        | { __typename: 'User', login: string }
       | null, commit: { oid: string } | null, comments: { totalCount: number } } | null } | null };

export type AddPullRequestReviewThreadMutationVariables = Exact<{
  pullRequestReviewId: string;
  path: string;
  body: string;
  subjectType: PullRequestReviewThreadSubjectType;
  line: number | null | undefined;
  side: DiffSide | null | undefined;
  startLine: number | null | undefined;
  startSide: DiffSide | null | undefined;
}>;


export type AddPullRequestReviewThreadMutation = { addPullRequestReviewThread: { thread: { id: string, comments: { nodes: Array<{ id: string, commit: { oid: string } | null, pullRequestReview: { id: string } | null } | null> | null } } | null, now: { id: string, path: string, subjectType: PullRequestReviewThreadSubjectType, diffSide: DiffSide, startDiffSide: DiffSide | null, line: number | null, startLine: number | null, originalLine: number | null, originalStartLine: number | null, isOutdated: boolean, isResolved: boolean, viewerCanReply: boolean, viewerCanResolve: boolean, viewerCanUnresolve: boolean, comments: { totalCount: number, pageInfo: { hasNextPage: boolean, endCursor: string | null }, nodes: Array<{ id: string, body: string, state: PullRequestReviewCommentState, createdAt: string, url: string, isMinimized: boolean, minimizedReason: string | null, viewerCanUpdate: boolean, viewerCanDelete: boolean, review: { id: string, body: string, state: PullRequestReviewState, createdAt: string, submittedAt: string | null, lastEditedAt: string | null, url: string, isMinimized: boolean, author:
              | { __typename: 'Bot', login: string }
              | { __typename: 'EnterpriseUserAccount', login: string }
              | { __typename: 'Mannequin', login: string }
              | { __typename: 'Organization', login: string }
              | { __typename: 'User', login: string }
             | null, commit: { oid: string } | null, comments: { totalCount: number } } | null, author:
            | { __typename: 'Bot', login: string }
            | { __typename: 'EnterpriseUserAccount', login: string }
            | { __typename: 'Mannequin', login: string }
            | { __typename: 'Organization', login: string }
            | { __typename: 'User', login: string }
           | null, commit: { oid: string } | null, originalCommit: { oid: string } | null, pullRequestReview: { id: string } | null } | null> | null } } | null } | null };

export type AddPullRequestReviewThreadReplyMutationVariables = Exact<{
  pullRequestReviewThreadId: string;
  body: string;
  pullRequestReviewId: string | null | undefined;
}>;


export type AddPullRequestReviewThreadReplyMutation = { addPullRequestReviewThreadReply: { comment: { id: string, state: PullRequestReviewCommentState, pullRequestReview: { id: string, state: PullRequestReviewState } | null } | null, now: { id: string, body: string, state: PullRequestReviewCommentState, createdAt: string, url: string, isMinimized: boolean, minimizedReason: string | null, viewerCanUpdate: boolean, viewerCanDelete: boolean, review: { id: string, body: string, state: PullRequestReviewState, createdAt: string, submittedAt: string | null, lastEditedAt: string | null, url: string, isMinimized: boolean, author:
          | { __typename: 'Bot', login: string }
          | { __typename: 'EnterpriseUserAccount', login: string }
          | { __typename: 'Mannequin', login: string }
          | { __typename: 'Organization', login: string }
          | { __typename: 'User', login: string }
         | null, commit: { oid: string } | null, comments: { totalCount: number } } | null, author:
        | { __typename: 'Bot', login: string }
        | { __typename: 'EnterpriseUserAccount', login: string }
        | { __typename: 'Mannequin', login: string }
        | { __typename: 'Organization', login: string }
        | { __typename: 'User', login: string }
       | null, commit: { oid: string } | null, originalCommit: { oid: string } | null, pullRequestReview: { id: string } | null } | null } | null };

export type BranchProtectionQueryVariables = Exact<{
  owner: string;
  name: string;
  qualified: string;
  branch: string;
}>;


export type BranchProtectionQuery = { rateLimit: { cost: number, limit: number, remaining: number, used: number, resetAt: string } | null, repository: { ref: { name: string, refUpdateRule: { requiredApprovingReviewCount: number | null, requiredStatusCheckContexts: Array<string | null> | null, requiresCodeOwnerReviews: boolean, requiresConversationResolution: boolean, requiresLinearHistory: boolean, requiresSignatures: boolean, viewerCanPush: boolean } | null, branchProtectionRule: { requiresApprovingReviews: boolean, requiredApprovingReviewCount: number | null, requiresCodeOwnerReviews: boolean, dismissesStaleReviews: boolean, requireLastPushApproval: boolean, requiresConversationResolution: boolean, requiresStatusChecks: boolean, requiresStrictStatusChecks: boolean, requiresLinearHistory: boolean, requiresCommitSignatures: boolean, requiresDeployments: boolean, lockBranch: boolean, requiredStatusChecks: Array<{ context: string, app: { databaseId: number | null } | null }> | null } | null } | null, mergeQueue: { configuration: { mergeMethod: PullRequestMergeMethod | null } | null } | null } | null };

export type BaseRulesFragment = { refUpdateRule: { requiredApprovingReviewCount: number | null, requiredStatusCheckContexts: Array<string | null> | null, requiresCodeOwnerReviews: boolean, requiresConversationResolution: boolean, requiresLinearHistory: boolean, requiresSignatures: boolean, viewerCanPush: boolean } | null, branchProtectionRule: { requiresApprovingReviews: boolean, requiredApprovingReviewCount: number | null, requiresCodeOwnerReviews: boolean, dismissesStaleReviews: boolean, requireLastPushApproval: boolean, requiresConversationResolution: boolean, requiresStatusChecks: boolean, requiresStrictStatusChecks: boolean, requiresLinearHistory: boolean, requiresCommitSignatures: boolean, requiresDeployments: boolean, lockBranch: boolean, requiredStatusChecks: Array<{ context: string, app: { databaseId: number | null } | null }> | null } | null };

export type CommitHoldersQueryVariables = Exact<{
  owner: string;
  name: string;
  ids: Array<string> | string;
  after: string | null | undefined;
}>;


export type CommitHoldersQuery = { rateLimit: { cost: number, limit: number, remaining: number, used: number, resetAt: string } | null, repository: { id: string } | null, nodes: Array<
    | { __typename: 'AddedToMergeQueueEvent' }
    | { __typename: 'AddedToProjectEvent' }
    | { __typename: 'AddedToProjectV2Event' }
    | { __typename: 'AddedToStackEvent' }
    | { __typename: 'App' }
    | { __typename: 'AssignedEvent' }
    | { __typename: 'AutoMergeDisabledEvent' }
    | { __typename: 'AutoMergeEnabledEvent' }
    | { __typename: 'AutoRebaseEnabledEvent' }
    | { __typename: 'AutoSquashEnabledEvent' }
    | { __typename: 'AutomaticBaseChangeFailedEvent' }
    | { __typename: 'AutomaticBaseChangeSucceededEvent' }
    | { __typename: 'BaseRefChangedEvent' }
    | { __typename: 'BaseRefDeletedEvent' }
    | { __typename: 'BaseRefForcePushedEvent' }
    | { __typename: 'Blob' }
    | { __typename: 'BlockedByAddedEvent' }
    | { __typename: 'BlockedByRemovedEvent' }
    | { __typename: 'BlockingAddedEvent' }
    | { __typename: 'BlockingRemovedEvent' }
    | { __typename: 'Bot' }
    | { __typename: 'BranchProtectionRule' }
    | { __typename: 'BypassForcePushAllowance' }
    | { __typename: 'BypassPullRequestAllowance' }
    | { __typename: 'CWE' }
    | { __typename: 'CheckRun' }
    | { __typename: 'CheckSuite' }
    | { __typename: 'ClosedEvent' }
    | { __typename: 'CodeOfConduct' }
    | { __typename: 'CommentDeletedEvent' }
    | { __typename: 'Commit', id: string, oid: string, associatedPullRequests: { pageInfo: { hasNextPage: boolean, endCursor: string | null }, nodes: Array<{ id: string, number: number, state: PullRequestState, headRefOid: string, baseRefName: string, isCrossRepository: boolean, mergeCommit: { oid: string } | null, headRef: { name: string } | null, repository: { id: string } } | null> | null } | null }
    | { __typename: 'CommitComment' }
    | { __typename: 'CommitCommentThread' }
    | { __typename: 'Comparison' }
    | { __typename: 'ConnectedEvent' }
    | { __typename: 'ConvertToDraftEvent' }
    | { __typename: 'ConvertedFromDraftEvent' }
    | { __typename: 'ConvertedNoteToIssueEvent' }
    | { __typename: 'ConvertedToDiscussionEvent' }
    | { __typename: 'CrossReferencedEvent' }
    | { __typename: 'DemilestonedEvent' }
    | { __typename: 'DependencyGraphManifest' }
    | { __typename: 'DeployKey' }
    | { __typename: 'DeployedEvent' }
    | { __typename: 'Deployment' }
    | { __typename: 'DeploymentEnvironmentChangedEvent' }
    | { __typename: 'DeploymentReview' }
    | { __typename: 'DeploymentStatus' }
    | { __typename: 'DisconnectedEvent' }
    | { __typename: 'Discussion' }
    | { __typename: 'DiscussionCategory' }
    | { __typename: 'DiscussionComment' }
    | { __typename: 'DiscussionPoll' }
    | { __typename: 'DiscussionPollOption' }
    | { __typename: 'DraftIssue' }
    | { __typename: 'Enterprise' }
    | { __typename: 'EnterpriseAdministratorInvitation' }
    | { __typename: 'EnterpriseIdentityProvider' }
    | { __typename: 'EnterpriseMemberInvitation' }
    | { __typename: 'EnterpriseRepositoryInfo' }
    | { __typename: 'EnterpriseServerInstallation' }
    | { __typename: 'EnterpriseServerUserAccount' }
    | { __typename: 'EnterpriseServerUserAccountEmail' }
    | { __typename: 'EnterpriseServerUserAccountsUpload' }
    | { __typename: 'EnterpriseTeam' }
    | { __typename: 'EnterpriseUserAccount' }
    | { __typename: 'Environment' }
    | { __typename: 'ExternalIdentity' }
    | { __typename: 'Gist' }
    | { __typename: 'GistComment' }
    | { __typename: 'HeadRefDeletedEvent' }
    | { __typename: 'HeadRefForcePushedEvent' }
    | { __typename: 'HeadRefRestoredEvent' }
    | { __typename: 'IpAllowListEntry' }
    | { __typename: 'Issue' }
    | { __typename: 'IssueComment' }
    | { __typename: 'IssueCommentPinnedEvent' }
    | { __typename: 'IssueCommentUnpinnedEvent' }
    | { __typename: 'IssueFieldAddedEvent' }
    | { __typename: 'IssueFieldChangedEvent' }
    | { __typename: 'IssueFieldDate' }
    | { __typename: 'IssueFieldDateValue' }
    | { __typename: 'IssueFieldMultiSelect' }
    | { __typename: 'IssueFieldMultiSelectValue' }
    | { __typename: 'IssueFieldNumber' }
    | { __typename: 'IssueFieldNumberValue' }
    | { __typename: 'IssueFieldRemovedEvent' }
    | { __typename: 'IssueFieldSingleSelect' }
    | { __typename: 'IssueFieldSingleSelectOption' }
    | { __typename: 'IssueFieldSingleSelectValue' }
    | { __typename: 'IssueFieldText' }
    | { __typename: 'IssueFieldTextValue' }
    | { __typename: 'IssueType' }
    | { __typename: 'IssueTypeAddedEvent' }
    | { __typename: 'IssueTypeChangedEvent' }
    | { __typename: 'IssueTypeRemovedEvent' }
    | { __typename: 'Label' }
    | { __typename: 'LabeledEvent' }
    | { __typename: 'Language' }
    | { __typename: 'License' }
    | { __typename: 'LinkedBranch' }
    | { __typename: 'LockedEvent' }
    | { __typename: 'Mannequin' }
    | { __typename: 'MarkedAsDuplicateEvent' }
    | { __typename: 'MarketplaceCategory' }
    | { __typename: 'MarketplaceListing' }
    | { __typename: 'MemberFeatureRequestNotification' }
    | { __typename: 'MembersCanDeleteReposClearAuditEntry' }
    | { __typename: 'MembersCanDeleteReposDisableAuditEntry' }
    | { __typename: 'MembersCanDeleteReposEnableAuditEntry' }
    | { __typename: 'MentionedEvent' }
    | { __typename: 'MergeQueue' }
    | { __typename: 'MergeQueueEntry' }
    | { __typename: 'MergedEvent' }
    | { __typename: 'MigrationSource' }
    | { __typename: 'Milestone' }
    | { __typename: 'MilestonedEvent' }
    | { __typename: 'MovedColumnsInProjectEvent' }
    | { __typename: 'OIDCProvider' }
    | { __typename: 'OauthApplicationCreateAuditEntry' }
    | { __typename: 'OrgAddBillingManagerAuditEntry' }
    | { __typename: 'OrgAddMemberAuditEntry' }
    | { __typename: 'OrgBlockUserAuditEntry' }
    | { __typename: 'OrgConfigDisableCollaboratorsOnlyAuditEntry' }
    | { __typename: 'OrgConfigEnableCollaboratorsOnlyAuditEntry' }
    | { __typename: 'OrgCreateAuditEntry' }
    | { __typename: 'OrgDisableOauthAppRestrictionsAuditEntry' }
    | { __typename: 'OrgDisableSamlAuditEntry' }
    | { __typename: 'OrgDisableTwoFactorRequirementAuditEntry' }
    | { __typename: 'OrgEnableOauthAppRestrictionsAuditEntry' }
    | { __typename: 'OrgEnableSamlAuditEntry' }
    | { __typename: 'OrgEnableTwoFactorRequirementAuditEntry' }
    | { __typename: 'OrgInviteMemberAuditEntry' }
    | { __typename: 'OrgInviteToBusinessAuditEntry' }
    | { __typename: 'OrgOauthAppAccessApprovedAuditEntry' }
    | { __typename: 'OrgOauthAppAccessBlockedAuditEntry' }
    | { __typename: 'OrgOauthAppAccessDeniedAuditEntry' }
    | { __typename: 'OrgOauthAppAccessRequestedAuditEntry' }
    | { __typename: 'OrgOauthAppAccessUnblockedAuditEntry' }
    | { __typename: 'OrgRemoveBillingManagerAuditEntry' }
    | { __typename: 'OrgRemoveMemberAuditEntry' }
    | { __typename: 'OrgRemoveOutsideCollaboratorAuditEntry' }
    | { __typename: 'OrgRestoreMemberAuditEntry' }
    | { __typename: 'OrgUnblockUserAuditEntry' }
    | { __typename: 'OrgUpdateDefaultRepositoryPermissionAuditEntry' }
    | { __typename: 'OrgUpdateMemberAuditEntry' }
    | { __typename: 'OrgUpdateMemberRepositoryCreationPermissionAuditEntry' }
    | { __typename: 'OrgUpdateMemberRepositoryInvitationPermissionAuditEntry' }
    | { __typename: 'Organization' }
    | { __typename: 'OrganizationIdentityProvider' }
    | { __typename: 'OrganizationInvitation' }
    | { __typename: 'OrganizationMigration' }
    | { __typename: 'Package' }
    | { __typename: 'PackageFile' }
    | { __typename: 'PackageTag' }
    | { __typename: 'PackageVersion' }
    | { __typename: 'ParentIssueAddedEvent' }
    | { __typename: 'ParentIssueRemovedEvent' }
    | { __typename: 'PendingAssigneeSuggestion' }
    | { __typename: 'PendingCloseSuggestion' }
    | { __typename: 'PendingFieldSuggestion' }
    | { __typename: 'PendingLabelSuggestion' }
    | { __typename: 'PendingTypeSuggestion' }
    | { __typename: 'PinnedDiscussion' }
    | { __typename: 'PinnedEnvironment' }
    | { __typename: 'PinnedEvent' }
    | { __typename: 'PinnedIssue' }
    | { __typename: 'PinnedIssueComment' }
    | { __typename: 'PrivateRepositoryForkingDisableAuditEntry' }
    | { __typename: 'PrivateRepositoryForkingEnableAuditEntry' }
    | { __typename: 'Project' }
    | { __typename: 'ProjectCard' }
    | { __typename: 'ProjectColumn' }
    | { __typename: 'ProjectV2' }
    | { __typename: 'ProjectV2Field' }
    | { __typename: 'ProjectV2Item' }
    | { __typename: 'ProjectV2ItemFieldDateValue' }
    | { __typename: 'ProjectV2ItemFieldIterationValue' }
    | { __typename: 'ProjectV2ItemFieldMultiSelectValue' }
    | { __typename: 'ProjectV2ItemFieldNumberValue' }
    | { __typename: 'ProjectV2ItemFieldSingleSelectValue' }
    | { __typename: 'ProjectV2ItemFieldTextValue' }
    | { __typename: 'ProjectV2ItemStatusChangedEvent' }
    | { __typename: 'ProjectV2IterationField' }
    | { __typename: 'ProjectV2MultiSelectField' }
    | { __typename: 'ProjectV2SingleSelectField' }
    | { __typename: 'ProjectV2StatusUpdate' }
    | { __typename: 'ProjectV2View' }
    | { __typename: 'ProjectV2Workflow' }
    | { __typename: 'PublicKey' }
    | { __typename: 'PullRequest' }
    | { __typename: 'PullRequestCommit' }
    | { __typename: 'PullRequestCommitCommentThread' }
    | { __typename: 'PullRequestReview' }
    | { __typename: 'PullRequestReviewComment' }
    | { __typename: 'PullRequestReviewThread' }
    | { __typename: 'PullRequestStack' }
    | { __typename: 'PullRequestStackEntry' }
    | { __typename: 'PullRequestThread' }
    | { __typename: 'Push' }
    | { __typename: 'PushAllowance' }
    | { __typename: 'Query' }
    | { __typename: 'Reaction' }
    | { __typename: 'ReadyForReviewEvent' }
    | { __typename: 'Ref' }
    | { __typename: 'ReferencedEvent' }
    | { __typename: 'Release' }
    | { __typename: 'ReleaseAsset' }
    | { __typename: 'RemovedFromMergeQueueEvent' }
    | { __typename: 'RemovedFromProjectEvent' }
    | { __typename: 'RemovedFromProjectV2Event' }
    | { __typename: 'RemovedFromStackEvent' }
    | { __typename: 'RenamedTitleEvent' }
    | { __typename: 'ReopenedEvent' }
    | { __typename: 'RepoAccessAuditEntry' }
    | { __typename: 'RepoAddMemberAuditEntry' }
    | { __typename: 'RepoAddTopicAuditEntry' }
    | { __typename: 'RepoArchivedAuditEntry' }
    | { __typename: 'RepoChangeMergeSettingAuditEntry' }
    | { __typename: 'RepoConfigDisableAnonymousGitAccessAuditEntry' }
    | { __typename: 'RepoConfigDisableCollaboratorsOnlyAuditEntry' }
    | { __typename: 'RepoConfigDisableContributorsOnlyAuditEntry' }
    | { __typename: 'RepoConfigDisableSockpuppetDisallowedAuditEntry' }
    | { __typename: 'RepoConfigEnableAnonymousGitAccessAuditEntry' }
    | { __typename: 'RepoConfigEnableCollaboratorsOnlyAuditEntry' }
    | { __typename: 'RepoConfigEnableContributorsOnlyAuditEntry' }
    | { __typename: 'RepoConfigEnableSockpuppetDisallowedAuditEntry' }
    | { __typename: 'RepoConfigLockAnonymousGitAccessAuditEntry' }
    | { __typename: 'RepoConfigUnlockAnonymousGitAccessAuditEntry' }
    | { __typename: 'RepoCreateAuditEntry' }
    | { __typename: 'RepoDestroyAuditEntry' }
    | { __typename: 'RepoRemoveMemberAuditEntry' }
    | { __typename: 'RepoRemoveTopicAuditEntry' }
    | { __typename: 'Repository' }
    | { __typename: 'RepositoryCustomProperty' }
    | { __typename: 'RepositoryInvitation' }
    | { __typename: 'RepositoryMigration' }
    | { __typename: 'RepositoryRule' }
    | { __typename: 'RepositoryRuleset' }
    | { __typename: 'RepositoryRulesetBypassActor' }
    | { __typename: 'RepositoryTopic' }
    | { __typename: 'RepositoryVisibilityChangeDisableAuditEntry' }
    | { __typename: 'RepositoryVisibilityChangeEnableAuditEntry' }
    | { __typename: 'RepositoryVulnerabilityAlert' }
    | { __typename: 'ReviewDismissalAllowance' }
    | { __typename: 'ReviewDismissedEvent' }
    | { __typename: 'ReviewRequest' }
    | { __typename: 'ReviewRequestRemovedEvent' }
    | { __typename: 'ReviewRequestedEvent' }
    | { __typename: 'SavedReply' }
    | { __typename: 'SecurityAdvisory' }
    | { __typename: 'SponsorsActivity' }
    | { __typename: 'SponsorsListing' }
    | { __typename: 'SponsorsListingFeaturedItem' }
    | { __typename: 'SponsorsTier' }
    | { __typename: 'Sponsorship' }
    | { __typename: 'SponsorshipNewsletter' }
    | { __typename: 'Status' }
    | { __typename: 'StatusCheckRollup' }
    | { __typename: 'StatusContext' }
    | { __typename: 'SubIssueAddedEvent' }
    | { __typename: 'SubIssueRemovedEvent' }
    | { __typename: 'SubscribedEvent' }
    | { __typename: 'Tag' }
    | { __typename: 'Team' }
    | { __typename: 'TeamAddMemberAuditEntry' }
    | { __typename: 'TeamAddRepositoryAuditEntry' }
    | { __typename: 'TeamChangeParentTeamAuditEntry' }
    | { __typename: 'TeamRemoveMemberAuditEntry' }
    | { __typename: 'TeamRemoveRepositoryAuditEntry' }
    | { __typename: 'Topic' }
    | { __typename: 'TransferredEvent' }
    | { __typename: 'Tree' }
    | { __typename: 'UnassignedEvent' }
    | { __typename: 'UnlabeledEvent' }
    | { __typename: 'UnlockedEvent' }
    | { __typename: 'UnmarkedAsDuplicateEvent' }
    | { __typename: 'UnpinnedEvent' }
    | { __typename: 'UnsubscribedEvent' }
    | { __typename: 'User' }
    | { __typename: 'UserBlockedEvent' }
    | { __typename: 'UserContentEdit' }
    | { __typename: 'UserList' }
    | { __typename: 'UserNamespaceRepository' }
    | { __typename: 'UserStatus' }
    | { __typename: 'VerifiableDomain' }
    | { __typename: 'Workflow' }
    | { __typename: 'WorkflowRun' }
    | { __typename: 'WorkflowRunFile' }
   | null> };

export type DeleteIssueCommentMutationVariables = Exact<{
  id: string;
}>;


export type DeleteIssueCommentMutation = { deleteIssueComment: { clientMutationId: string | null } | null };

export type DeletePullRequestReviewMutationVariables = Exact<{
  pullRequestReviewId: string;
}>;


export type DeletePullRequestReviewMutation = { deletePullRequestReview: { pullRequestReview: { id: string } | null } | null };

export type DeletePullRequestReviewCommentMutationVariables = Exact<{
  id: string;
}>;


export type DeletePullRequestReviewCommentMutation = { deletePullRequestReviewComment: { pullRequestReview: { id: string } | null, now: { id: string, body: string, state: PullRequestReviewState, createdAt: string, submittedAt: string | null, lastEditedAt: string | null, url: string, isMinimized: boolean, author:
        | { __typename: 'Bot', login: string }
        | { __typename: 'EnterpriseUserAccount', login: string }
        | { __typename: 'Mannequin', login: string }
        | { __typename: 'Organization', login: string }
        | { __typename: 'User', login: string }
       | null, commit: { oid: string } | null, comments: { totalCount: number }, replies: { nodes: Array<{ replyTo: { id: string } | null } | null> | null } } | null } | null };

export type DequeuePullRequestMutationVariables = Exact<{
  id: string;
}>;


export type DequeuePullRequestMutation = { dequeuePullRequest: { mergeQueueEntry: { id: string, position: number, state: MergeQueueEntryState, jump: boolean, solo: boolean, enqueuedAt: string, estimatedTimeToMerge: number | null, headCommit: { oid: string } | null, pullRequest: { number: number } | null } | null } | null };

export type DisablePullRequestAutoMergeMutationVariables = Exact<{
  pullRequestId: string;
}>;


export type DisablePullRequestAutoMergeMutation = { disablePullRequestAutoMerge: { pullRequest: { number: number, headRefOid: string, state: PullRequestState, isInMergeQueue: boolean, autoMergeRequest: { mergeMethod: PullRequestMergeMethod, enabledAt: string | null, commitHeadline: string | null, commitBody: string | null, enabledBy:
          | { __typename: 'Bot', login: string }
          | { __typename: 'EnterpriseUserAccount', login: string }
          | { __typename: 'Mannequin', login: string }
          | { __typename: 'Organization', login: string }
          | { __typename: 'User', login: string }
         | null } | null } | null } | null };

export type EnablePullRequestAutoMergeMutationVariables = Exact<{
  pullRequestId: string;
  mergeMethod: PullRequestMergeMethod;
  expectedHeadOid: string;
  commitHeadline: string | null | undefined;
  commitBody: string | null | undefined;
}>;


export type EnablePullRequestAutoMergeMutation = { enablePullRequestAutoMerge: { pullRequest: { number: number, headRefOid: string, state: PullRequestState, isInMergeQueue: boolean, autoMergeRequest: { mergeMethod: PullRequestMergeMethod, enabledAt: string | null, commitHeadline: string | null, commitBody: string | null, enabledBy:
          | { __typename: 'Bot', login: string }
          | { __typename: 'EnterpriseUserAccount', login: string }
          | { __typename: 'Mannequin', login: string }
          | { __typename: 'Organization', login: string }
          | { __typename: 'User', login: string }
         | null } | null } | null } | null };

export type EnqueuePullRequestMutationVariables = Exact<{
  pullRequestId: string;
  expectedHeadOid: string;
  jump: boolean;
}>;


export type EnqueuePullRequestMutation = { enqueuePullRequest: { mergeQueueEntry: { id: string, position: number, state: MergeQueueEntryState, jump: boolean, solo: boolean, enqueuedAt: string, estimatedTimeToMerge: number | null, headCommit: { oid: string } | null, pullRequest: { number: number } | null } | null } | null };

export type MarkFileAsViewedMutationVariables = Exact<{
  pullRequestId: string;
  path: string;
}>;


export type MarkFileAsViewedMutation = { markFileAsViewed: { pullRequest: { id: string } | null } | null };

export type MergeChecksQueryVariables = Exact<{
  owner: string;
  name: string;
  number: number;
  after: string;
}>;


export type MergeChecksQuery = { rateLimit: { cost: number, limit: number, remaining: number, used: number, resetAt: string } | null, repository: { pullRequest: { headRefOid: string, statusCheckRollup: { contexts: { pageInfo: { hasNextPage: boolean, endCursor: string | null }, nodes: Array<
            | { __typename: 'CheckRun', name: string, status: CheckStatusState, conclusion: CheckConclusionState | null, detailsUrl: string | null, url: string, isRequired: boolean }
            | { __typename: 'StatusContext', context: string, state: StatusState, targetUrl: string | null, isRequired: boolean }
           | null> | null } } | null } | null } | null };

type MergeCheck_CheckRun_Fragment = { __typename: 'CheckRun', name: string, status: CheckStatusState, conclusion: CheckConclusionState | null, detailsUrl: string | null, url: string, isRequired: boolean };

type MergeCheck_StatusContext_Fragment = { __typename: 'StatusContext', context: string, state: StatusState, targetUrl: string | null, isRequired: boolean };

export type MergeCheckFragment =
  | MergeCheck_CheckRun_Fragment
  | MergeCheck_StatusContext_Fragment
;

export type MergeQueueQueryVariables = Exact<{
  owner: string;
  name: string;
  branch: string;
}>;


export type MergeQueueQuery = { rateLimit: { cost: number, limit: number, remaining: number, used: number, resetAt: string } | null, repository: { mergeQueue: { id: string, url: string, nextEntryEstimatedTimeToMerge: number | null, configuration: { mergeMethod: PullRequestMergeMethod | null, mergingStrategy: MergeQueueMergingStrategy | null, checkResponseTimeout: number | null, maximumEntriesToBuild: number | null, maximumEntriesToMerge: number | null, minimumEntriesToMerge: number | null, minimumEntriesToMergeWaitTime: number | null } | null, entries: { totalCount: number, nodes: Array<{ id: string, position: number, state: MergeQueueEntryState, enqueuedAt: string, estimatedTimeToMerge: number | null, jump: boolean, solo: boolean, enqueuer:
            | { __typename: 'Bot', login: string }
            | { __typename: 'EnterpriseUserAccount', login: string }
            | { __typename: 'Mannequin', login: string }
            | { __typename: 'Organization', login: string }
            | { __typename: 'User', login: string }
          , baseCommit: { oid: string } | null, headCommit: { oid: string } | null, pullRequest: { id: string, number: number, title: string, url: string, headRefOid: string, viewerDidAuthor: boolean, author:
              | { __typename: 'Bot', login: string }
              | { __typename: 'EnterpriseUserAccount', login: string }
              | { __typename: 'Mannequin', login: string }
              | { __typename: 'Organization', login: string }
              | { __typename: 'User', login: string }
             | null } | null } | null> | null } | null } | null } | null };

export type MergeSnapshotQueryVariables = Exact<{
  owner: string;
  name: string;
  number: number;
  login: string;
}>;


export type MergeSnapshotQuery = { rateLimit: { cost: number, limit: number, remaining: number, used: number, resetAt: string } | null, repository: { isArchived: boolean, viewerPermission: RepositoryPermission | null, mergeCommitAllowed: boolean, squashMergeAllowed: boolean, rebaseMergeAllowed: boolean, viewerDefaultMergeMethod: PullRequestMergeMethod, squashMergeCommitTitle: SquashMergeCommitTitle, squashMergeCommitMessage: SquashMergeCommitMessage, pullRequest: { url: string, state: PullRequestState, isDraft: boolean, locked: boolean, mergeable: MergeableState, mergeStateStatus: MergeStateStatus, reviewDecision: PullRequestReviewDecision | null, headRefOid: string, baseRefName: string, viewerDidAuthor: boolean, viewerCanMergeAsAdmin: boolean, viewerCanEnableAutoMerge: boolean, viewerCanDisableAutoMerge: boolean, isMergeQueueEnabled: boolean, isInMergeQueue: boolean, author:
        | { __typename: 'Bot', login: string }
        | { __typename: 'EnterpriseUserAccount', login: string }
        | { __typename: 'Mannequin', login: string }
        | { __typename: 'Organization', login: string }
        | { __typename: 'User', login: string }
       | null, baseRef: { target:
          | { __typename: 'Blob', oid: string }
          | { __typename: 'Commit', oid: string }
          | { __typename: 'Tag', oid: string }
          | { __typename: 'Tree', oid: string }
         | null, refUpdateRule: { requiredApprovingReviewCount: number | null, requiredStatusCheckContexts: Array<string | null> | null, requiresCodeOwnerReviews: boolean, requiresConversationResolution: boolean, requiresLinearHistory: boolean, requiresSignatures: boolean, viewerCanPush: boolean } | null, branchProtectionRule: { requiresApprovingReviews: boolean, requiredApprovingReviewCount: number | null, requiresCodeOwnerReviews: boolean, dismissesStaleReviews: boolean, requireLastPushApproval: boolean, requiresConversationResolution: boolean, requiresStatusChecks: boolean, requiresStrictStatusChecks: boolean, requiresLinearHistory: boolean, requiresCommitSignatures: boolean, requiresDeployments: boolean, lockBranch: boolean, requiredStatusChecks: Array<{ context: string, app: { databaseId: number | null } | null }> | null } | null } | null, stackEntry: { position: number, stack: { number: number, baseRefName: string, entries: { nodes: Array<{ pullRequest: { baseRefName: string, isMergeQueueEnabled: boolean, baseRef: { refUpdateRule: { requiredApprovingReviewCount: number | null, requiredStatusCheckContexts: Array<string | null> | null, requiresCodeOwnerReviews: boolean, requiresConversationResolution: boolean, requiresLinearHistory: boolean, requiresSignatures: boolean, viewerCanPush: boolean } | null, branchProtectionRule: { requiresApprovingReviews: boolean, requiredApprovingReviewCount: number | null, requiresCodeOwnerReviews: boolean, dismissesStaleReviews: boolean, requireLastPushApproval: boolean, requiresConversationResolution: boolean, requiresStatusChecks: boolean, requiresStrictStatusChecks: boolean, requiresLinearHistory: boolean, requiresCommitSignatures: boolean, requiresDeployments: boolean, lockBranch: boolean, requiredStatusChecks: Array<{ context: string, app: { databaseId: number | null } | null }> | null } | null } | null, mergeQueue: { configuration: { mergeMethod: PullRequestMergeMethod | null } | null } | null } | null } | null> | null } } | null } | null, mergeQueueEntry: { position: number } | null, mergeQueue: { configuration: { mergeMethod: PullRequestMergeMethod | null } | null } | null, autoMergeRequest: { mergeMethod: PullRequestMergeMethod, enabledBy:
          | { __typename: 'Bot', login: string }
          | { __typename: 'EnterpriseUserAccount', login: string }
          | { __typename: 'Mannequin', login: string }
          | { __typename: 'Organization', login: string }
          | { __typename: 'User', login: string }
         | null } | null, latestOpinionatedReviews: { totalCount: number, nodes: Array<{ state: PullRequestReviewState, authorCanPushToRepository: boolean, author:
            | { __typename: 'Bot', login: string }
            | { __typename: 'EnterpriseUserAccount', login: string }
            | { __typename: 'Mannequin', login: string }
            | { __typename: 'Organization', login: string }
            | { __typename: 'User', login: string }
           | null, commit: { oid: string } | null, onBehalfOf: { totalCount: number, nodes: Array<{ combinedSlug: string } | null> | null } } | null> | null } | null, reviewRequests: { totalCount: number, nodes: Array<{ asCodeOwner: boolean, requestedReviewer:
            | { __typename: 'Bot', login: string }
            | { __typename: 'EnterpriseTeam' }
            | { __typename: 'Mannequin', login: string }
            | { __typename: 'Team', combinedSlug: string, members: { nodes: Array<{ login: string } | null> | null } }
            | { __typename: 'User', login: string }
           | null } | null> | null } | null, viewerPendingReview: { nodes: Array<{ id: string, commit: { oid: string } | null, comments: { totalCount: number } } | null> | null } | null, reviewThreads: { totalCount: number, nodes: Array<{ isResolved: boolean } | null> | null }, statusCheckRollup: { contexts: { totalCount: number, checkRunCountsByState: Array<{ state: CheckRunState, count: number }> | null, statusContextCountsByState: Array<{ state: StatusState, count: number }> | null, pageInfo: { hasNextPage: boolean, endCursor: string | null }, nodes: Array<
            | { __typename: 'CheckRun', name: string, status: CheckStatusState, conclusion: CheckConclusionState | null, detailsUrl: string | null, url: string, isRequired: boolean }
            | { __typename: 'StatusContext', context: string, state: StatusState, targetUrl: string | null, isRequired: boolean }
           | null> | null } } | null, commits: { nodes: Array<{ commit: { oid: string, checkSuites: { totalCount: number, nodes: Array<{ status: CheckStatusState, app: { databaseId: number | null } | null, workflowRun: { databaseId: number | null } | null } | null> | null } | null } } | null> | null } } | null } | null };

export type MergeTextQueryVariables = Exact<{
  owner: string;
  name: string;
  number: number;
}>;


export type MergeTextQuery = { rateLimit: { cost: number, limit: number, remaining: number, used: number, resetAt: string } | null, repository: { pullRequest: { headRefOid: string, squashTitle: string, squashMessage: string } | null } | null };

export type MergedPullRequestsQueryVariables = Exact<{
  owner: string;
  name: string;
  b0: string;
  b1: string;
  b2: string;
  b3: string;
  b4: string;
  b5: string;
  b6: string;
  b7: string;
  b8: string;
  b9: string;
  first: number;
}>;


export type MergedPullRequestsQuery = { rateLimit: { cost: number, limit: number, remaining: number, used: number, resetAt: string } | null, repository: { b0: { nodes: Array<{ number: number, createdAt: string, baseRefName: string, headRefName: string, headRefOid: string, isCrossRepository: boolean, baseRef: { target:
            | { __typename: 'Blob', oid: string }
            | { __typename: 'Commit', oid: string }
            | { __typename: 'Tag', oid: string }
            | { __typename: 'Tree', oid: string }
           | null, refUpdateRule: { pattern: string } | null } | null, commits: { nodes: Array<{ commit: { oid: string } } | null> | null }, mergeCommit: { oid: string, parents: { nodes: Array<{ oid: string } | null> | null } } | null, stackEntry: { position: number, stack: { number: number } | null } | null } | null> | null }, b1: { nodes: Array<{ number: number, createdAt: string, baseRefName: string, headRefName: string, headRefOid: string, isCrossRepository: boolean, baseRef: { target:
            | { __typename: 'Blob', oid: string }
            | { __typename: 'Commit', oid: string }
            | { __typename: 'Tag', oid: string }
            | { __typename: 'Tree', oid: string }
           | null, refUpdateRule: { pattern: string } | null } | null, commits: { nodes: Array<{ commit: { oid: string } } | null> | null }, mergeCommit: { oid: string, parents: { nodes: Array<{ oid: string } | null> | null } } | null, stackEntry: { position: number, stack: { number: number } | null } | null } | null> | null }, b2: { nodes: Array<{ number: number, createdAt: string, baseRefName: string, headRefName: string, headRefOid: string, isCrossRepository: boolean, baseRef: { target:
            | { __typename: 'Blob', oid: string }
            | { __typename: 'Commit', oid: string }
            | { __typename: 'Tag', oid: string }
            | { __typename: 'Tree', oid: string }
           | null, refUpdateRule: { pattern: string } | null } | null, commits: { nodes: Array<{ commit: { oid: string } } | null> | null }, mergeCommit: { oid: string, parents: { nodes: Array<{ oid: string } | null> | null } } | null, stackEntry: { position: number, stack: { number: number } | null } | null } | null> | null }, b3: { nodes: Array<{ number: number, createdAt: string, baseRefName: string, headRefName: string, headRefOid: string, isCrossRepository: boolean, baseRef: { target:
            | { __typename: 'Blob', oid: string }
            | { __typename: 'Commit', oid: string }
            | { __typename: 'Tag', oid: string }
            | { __typename: 'Tree', oid: string }
           | null, refUpdateRule: { pattern: string } | null } | null, commits: { nodes: Array<{ commit: { oid: string } } | null> | null }, mergeCommit: { oid: string, parents: { nodes: Array<{ oid: string } | null> | null } } | null, stackEntry: { position: number, stack: { number: number } | null } | null } | null> | null }, b4: { nodes: Array<{ number: number, createdAt: string, baseRefName: string, headRefName: string, headRefOid: string, isCrossRepository: boolean, baseRef: { target:
            | { __typename: 'Blob', oid: string }
            | { __typename: 'Commit', oid: string }
            | { __typename: 'Tag', oid: string }
            | { __typename: 'Tree', oid: string }
           | null, refUpdateRule: { pattern: string } | null } | null, commits: { nodes: Array<{ commit: { oid: string } } | null> | null }, mergeCommit: { oid: string, parents: { nodes: Array<{ oid: string } | null> | null } } | null, stackEntry: { position: number, stack: { number: number } | null } | null } | null> | null }, b5: { nodes: Array<{ number: number, createdAt: string, baseRefName: string, headRefName: string, headRefOid: string, isCrossRepository: boolean, baseRef: { target:
            | { __typename: 'Blob', oid: string }
            | { __typename: 'Commit', oid: string }
            | { __typename: 'Tag', oid: string }
            | { __typename: 'Tree', oid: string }
           | null, refUpdateRule: { pattern: string } | null } | null, commits: { nodes: Array<{ commit: { oid: string } } | null> | null }, mergeCommit: { oid: string, parents: { nodes: Array<{ oid: string } | null> | null } } | null, stackEntry: { position: number, stack: { number: number } | null } | null } | null> | null }, b6: { nodes: Array<{ number: number, createdAt: string, baseRefName: string, headRefName: string, headRefOid: string, isCrossRepository: boolean, baseRef: { target:
            | { __typename: 'Blob', oid: string }
            | { __typename: 'Commit', oid: string }
            | { __typename: 'Tag', oid: string }
            | { __typename: 'Tree', oid: string }
           | null, refUpdateRule: { pattern: string } | null } | null, commits: { nodes: Array<{ commit: { oid: string } } | null> | null }, mergeCommit: { oid: string, parents: { nodes: Array<{ oid: string } | null> | null } } | null, stackEntry: { position: number, stack: { number: number } | null } | null } | null> | null }, b7: { nodes: Array<{ number: number, createdAt: string, baseRefName: string, headRefName: string, headRefOid: string, isCrossRepository: boolean, baseRef: { target:
            | { __typename: 'Blob', oid: string }
            | { __typename: 'Commit', oid: string }
            | { __typename: 'Tag', oid: string }
            | { __typename: 'Tree', oid: string }
           | null, refUpdateRule: { pattern: string } | null } | null, commits: { nodes: Array<{ commit: { oid: string } } | null> | null }, mergeCommit: { oid: string, parents: { nodes: Array<{ oid: string } | null> | null } } | null, stackEntry: { position: number, stack: { number: number } | null } | null } | null> | null }, b8: { nodes: Array<{ number: number, createdAt: string, baseRefName: string, headRefName: string, headRefOid: string, isCrossRepository: boolean, baseRef: { target:
            | { __typename: 'Blob', oid: string }
            | { __typename: 'Commit', oid: string }
            | { __typename: 'Tag', oid: string }
            | { __typename: 'Tree', oid: string }
           | null, refUpdateRule: { pattern: string } | null } | null, commits: { nodes: Array<{ commit: { oid: string } } | null> | null }, mergeCommit: { oid: string, parents: { nodes: Array<{ oid: string } | null> | null } } | null, stackEntry: { position: number, stack: { number: number } | null } | null } | null> | null }, b9: { nodes: Array<{ number: number, createdAt: string, baseRefName: string, headRefName: string, headRefOid: string, isCrossRepository: boolean, baseRef: { target:
            | { __typename: 'Blob', oid: string }
            | { __typename: 'Commit', oid: string }
            | { __typename: 'Tag', oid: string }
            | { __typename: 'Tree', oid: string }
           | null, refUpdateRule: { pattern: string } | null } | null, commits: { nodes: Array<{ commit: { oid: string } } | null> | null }, mergeCommit: { oid: string, parents: { nodes: Array<{ oid: string } | null> | null } } | null, stackEntry: { position: number, stack: { number: number } | null } | null } | null> | null } } | null };

export type MergedPullRequestFieldsFragment = { number: number, createdAt: string, baseRefName: string, headRefName: string, headRefOid: string, isCrossRepository: boolean, baseRef: { target:
      | { __typename: 'Blob', oid: string }
      | { __typename: 'Commit', oid: string }
      | { __typename: 'Tag', oid: string }
      | { __typename: 'Tree', oid: string }
     | null, refUpdateRule: { pattern: string } | null } | null, commits: { nodes: Array<{ commit: { oid: string } } | null> | null }, mergeCommit: { oid: string, parents: { nodes: Array<{ oid: string } | null> | null } } | null, stackEntry: { position: number, stack: { number: number } | null } | null };

export type MoveTermsMutationVariables = Exact<{
  repositoryId: string;
  before: string;
  after: string;
}>;


export type MoveTermsMutation = { updateRefs: { clientMutationId: string | null } | null };

export type PendingCommentsQueryVariables = Exact<{
  id: string;
  first: number;
  after: string | null | undefined;
}>;


export type PendingCommentsQuery = { rateLimit: { cost: number, limit: number, remaining: number, used: number, resetAt: string } | null, node:
    | { __typename: 'AddedToMergeQueueEvent' }
    | { __typename: 'AddedToProjectEvent' }
    | { __typename: 'AddedToProjectV2Event' }
    | { __typename: 'AddedToStackEvent' }
    | { __typename: 'App' }
    | { __typename: 'AssignedEvent' }
    | { __typename: 'AutoMergeDisabledEvent' }
    | { __typename: 'AutoMergeEnabledEvent' }
    | { __typename: 'AutoRebaseEnabledEvent' }
    | { __typename: 'AutoSquashEnabledEvent' }
    | { __typename: 'AutomaticBaseChangeFailedEvent' }
    | { __typename: 'AutomaticBaseChangeSucceededEvent' }
    | { __typename: 'BaseRefChangedEvent' }
    | { __typename: 'BaseRefDeletedEvent' }
    | { __typename: 'BaseRefForcePushedEvent' }
    | { __typename: 'Blob' }
    | { __typename: 'BlockedByAddedEvent' }
    | { __typename: 'BlockedByRemovedEvent' }
    | { __typename: 'BlockingAddedEvent' }
    | { __typename: 'BlockingRemovedEvent' }
    | { __typename: 'Bot' }
    | { __typename: 'BranchProtectionRule' }
    | { __typename: 'BypassForcePushAllowance' }
    | { __typename: 'BypassPullRequestAllowance' }
    | { __typename: 'CWE' }
    | { __typename: 'CheckRun' }
    | { __typename: 'CheckSuite' }
    | { __typename: 'ClosedEvent' }
    | { __typename: 'CodeOfConduct' }
    | { __typename: 'CommentDeletedEvent' }
    | { __typename: 'Commit' }
    | { __typename: 'CommitComment' }
    | { __typename: 'CommitCommentThread' }
    | { __typename: 'Comparison' }
    | { __typename: 'ConnectedEvent' }
    | { __typename: 'ConvertToDraftEvent' }
    | { __typename: 'ConvertedFromDraftEvent' }
    | { __typename: 'ConvertedNoteToIssueEvent' }
    | { __typename: 'ConvertedToDiscussionEvent' }
    | { __typename: 'CrossReferencedEvent' }
    | { __typename: 'DemilestonedEvent' }
    | { __typename: 'DependencyGraphManifest' }
    | { __typename: 'DeployKey' }
    | { __typename: 'DeployedEvent' }
    | { __typename: 'Deployment' }
    | { __typename: 'DeploymentEnvironmentChangedEvent' }
    | { __typename: 'DeploymentReview' }
    | { __typename: 'DeploymentStatus' }
    | { __typename: 'DisconnectedEvent' }
    | { __typename: 'Discussion' }
    | { __typename: 'DiscussionCategory' }
    | { __typename: 'DiscussionComment' }
    | { __typename: 'DiscussionPoll' }
    | { __typename: 'DiscussionPollOption' }
    | { __typename: 'DraftIssue' }
    | { __typename: 'Enterprise' }
    | { __typename: 'EnterpriseAdministratorInvitation' }
    | { __typename: 'EnterpriseIdentityProvider' }
    | { __typename: 'EnterpriseMemberInvitation' }
    | { __typename: 'EnterpriseRepositoryInfo' }
    | { __typename: 'EnterpriseServerInstallation' }
    | { __typename: 'EnterpriseServerUserAccount' }
    | { __typename: 'EnterpriseServerUserAccountEmail' }
    | { __typename: 'EnterpriseServerUserAccountsUpload' }
    | { __typename: 'EnterpriseTeam' }
    | { __typename: 'EnterpriseUserAccount' }
    | { __typename: 'Environment' }
    | { __typename: 'ExternalIdentity' }
    | { __typename: 'Gist' }
    | { __typename: 'GistComment' }
    | { __typename: 'HeadRefDeletedEvent' }
    | { __typename: 'HeadRefForcePushedEvent' }
    | { __typename: 'HeadRefRestoredEvent' }
    | { __typename: 'IpAllowListEntry' }
    | { __typename: 'Issue' }
    | { __typename: 'IssueComment' }
    | { __typename: 'IssueCommentPinnedEvent' }
    | { __typename: 'IssueCommentUnpinnedEvent' }
    | { __typename: 'IssueFieldAddedEvent' }
    | { __typename: 'IssueFieldChangedEvent' }
    | { __typename: 'IssueFieldDate' }
    | { __typename: 'IssueFieldDateValue' }
    | { __typename: 'IssueFieldMultiSelect' }
    | { __typename: 'IssueFieldMultiSelectValue' }
    | { __typename: 'IssueFieldNumber' }
    | { __typename: 'IssueFieldNumberValue' }
    | { __typename: 'IssueFieldRemovedEvent' }
    | { __typename: 'IssueFieldSingleSelect' }
    | { __typename: 'IssueFieldSingleSelectOption' }
    | { __typename: 'IssueFieldSingleSelectValue' }
    | { __typename: 'IssueFieldText' }
    | { __typename: 'IssueFieldTextValue' }
    | { __typename: 'IssueType' }
    | { __typename: 'IssueTypeAddedEvent' }
    | { __typename: 'IssueTypeChangedEvent' }
    | { __typename: 'IssueTypeRemovedEvent' }
    | { __typename: 'Label' }
    | { __typename: 'LabeledEvent' }
    | { __typename: 'Language' }
    | { __typename: 'License' }
    | { __typename: 'LinkedBranch' }
    | { __typename: 'LockedEvent' }
    | { __typename: 'Mannequin' }
    | { __typename: 'MarkedAsDuplicateEvent' }
    | { __typename: 'MarketplaceCategory' }
    | { __typename: 'MarketplaceListing' }
    | { __typename: 'MemberFeatureRequestNotification' }
    | { __typename: 'MembersCanDeleteReposClearAuditEntry' }
    | { __typename: 'MembersCanDeleteReposDisableAuditEntry' }
    | { __typename: 'MembersCanDeleteReposEnableAuditEntry' }
    | { __typename: 'MentionedEvent' }
    | { __typename: 'MergeQueue' }
    | { __typename: 'MergeQueueEntry' }
    | { __typename: 'MergedEvent' }
    | { __typename: 'MigrationSource' }
    | { __typename: 'Milestone' }
    | { __typename: 'MilestonedEvent' }
    | { __typename: 'MovedColumnsInProjectEvent' }
    | { __typename: 'OIDCProvider' }
    | { __typename: 'OauthApplicationCreateAuditEntry' }
    | { __typename: 'OrgAddBillingManagerAuditEntry' }
    | { __typename: 'OrgAddMemberAuditEntry' }
    | { __typename: 'OrgBlockUserAuditEntry' }
    | { __typename: 'OrgConfigDisableCollaboratorsOnlyAuditEntry' }
    | { __typename: 'OrgConfigEnableCollaboratorsOnlyAuditEntry' }
    | { __typename: 'OrgCreateAuditEntry' }
    | { __typename: 'OrgDisableOauthAppRestrictionsAuditEntry' }
    | { __typename: 'OrgDisableSamlAuditEntry' }
    | { __typename: 'OrgDisableTwoFactorRequirementAuditEntry' }
    | { __typename: 'OrgEnableOauthAppRestrictionsAuditEntry' }
    | { __typename: 'OrgEnableSamlAuditEntry' }
    | { __typename: 'OrgEnableTwoFactorRequirementAuditEntry' }
    | { __typename: 'OrgInviteMemberAuditEntry' }
    | { __typename: 'OrgInviteToBusinessAuditEntry' }
    | { __typename: 'OrgOauthAppAccessApprovedAuditEntry' }
    | { __typename: 'OrgOauthAppAccessBlockedAuditEntry' }
    | { __typename: 'OrgOauthAppAccessDeniedAuditEntry' }
    | { __typename: 'OrgOauthAppAccessRequestedAuditEntry' }
    | { __typename: 'OrgOauthAppAccessUnblockedAuditEntry' }
    | { __typename: 'OrgRemoveBillingManagerAuditEntry' }
    | { __typename: 'OrgRemoveMemberAuditEntry' }
    | { __typename: 'OrgRemoveOutsideCollaboratorAuditEntry' }
    | { __typename: 'OrgRestoreMemberAuditEntry' }
    | { __typename: 'OrgUnblockUserAuditEntry' }
    | { __typename: 'OrgUpdateDefaultRepositoryPermissionAuditEntry' }
    | { __typename: 'OrgUpdateMemberAuditEntry' }
    | { __typename: 'OrgUpdateMemberRepositoryCreationPermissionAuditEntry' }
    | { __typename: 'OrgUpdateMemberRepositoryInvitationPermissionAuditEntry' }
    | { __typename: 'Organization' }
    | { __typename: 'OrganizationIdentityProvider' }
    | { __typename: 'OrganizationInvitation' }
    | { __typename: 'OrganizationMigration' }
    | { __typename: 'Package' }
    | { __typename: 'PackageFile' }
    | { __typename: 'PackageTag' }
    | { __typename: 'PackageVersion' }
    | { __typename: 'ParentIssueAddedEvent' }
    | { __typename: 'ParentIssueRemovedEvent' }
    | { __typename: 'PendingAssigneeSuggestion' }
    | { __typename: 'PendingCloseSuggestion' }
    | { __typename: 'PendingFieldSuggestion' }
    | { __typename: 'PendingLabelSuggestion' }
    | { __typename: 'PendingTypeSuggestion' }
    | { __typename: 'PinnedDiscussion' }
    | { __typename: 'PinnedEnvironment' }
    | { __typename: 'PinnedEvent' }
    | { __typename: 'PinnedIssue' }
    | { __typename: 'PinnedIssueComment' }
    | { __typename: 'PrivateRepositoryForkingDisableAuditEntry' }
    | { __typename: 'PrivateRepositoryForkingEnableAuditEntry' }
    | { __typename: 'Project' }
    | { __typename: 'ProjectCard' }
    | { __typename: 'ProjectColumn' }
    | { __typename: 'ProjectV2' }
    | { __typename: 'ProjectV2Field' }
    | { __typename: 'ProjectV2Item' }
    | { __typename: 'ProjectV2ItemFieldDateValue' }
    | { __typename: 'ProjectV2ItemFieldIterationValue' }
    | { __typename: 'ProjectV2ItemFieldMultiSelectValue' }
    | { __typename: 'ProjectV2ItemFieldNumberValue' }
    | { __typename: 'ProjectV2ItemFieldSingleSelectValue' }
    | { __typename: 'ProjectV2ItemFieldTextValue' }
    | { __typename: 'ProjectV2ItemStatusChangedEvent' }
    | { __typename: 'ProjectV2IterationField' }
    | { __typename: 'ProjectV2MultiSelectField' }
    | { __typename: 'ProjectV2SingleSelectField' }
    | { __typename: 'ProjectV2StatusUpdate' }
    | { __typename: 'ProjectV2View' }
    | { __typename: 'ProjectV2Workflow' }
    | { __typename: 'PublicKey' }
    | { __typename: 'PullRequest' }
    | { __typename: 'PullRequestCommit' }
    | { __typename: 'PullRequestCommitCommentThread' }
    | { __typename: 'PullRequestReview', comments: { totalCount: number, pageInfo: { hasNextPage: boolean, endCursor: string | null }, nodes: Array<{ id: string } | null> | null } }
    | { __typename: 'PullRequestReviewComment' }
    | { __typename: 'PullRequestReviewThread' }
    | { __typename: 'PullRequestStack' }
    | { __typename: 'PullRequestStackEntry' }
    | { __typename: 'PullRequestThread' }
    | { __typename: 'Push' }
    | { __typename: 'PushAllowance' }
    | { __typename: 'Query' }
    | { __typename: 'Reaction' }
    | { __typename: 'ReadyForReviewEvent' }
    | { __typename: 'Ref' }
    | { __typename: 'ReferencedEvent' }
    | { __typename: 'Release' }
    | { __typename: 'ReleaseAsset' }
    | { __typename: 'RemovedFromMergeQueueEvent' }
    | { __typename: 'RemovedFromProjectEvent' }
    | { __typename: 'RemovedFromProjectV2Event' }
    | { __typename: 'RemovedFromStackEvent' }
    | { __typename: 'RenamedTitleEvent' }
    | { __typename: 'ReopenedEvent' }
    | { __typename: 'RepoAccessAuditEntry' }
    | { __typename: 'RepoAddMemberAuditEntry' }
    | { __typename: 'RepoAddTopicAuditEntry' }
    | { __typename: 'RepoArchivedAuditEntry' }
    | { __typename: 'RepoChangeMergeSettingAuditEntry' }
    | { __typename: 'RepoConfigDisableAnonymousGitAccessAuditEntry' }
    | { __typename: 'RepoConfigDisableCollaboratorsOnlyAuditEntry' }
    | { __typename: 'RepoConfigDisableContributorsOnlyAuditEntry' }
    | { __typename: 'RepoConfigDisableSockpuppetDisallowedAuditEntry' }
    | { __typename: 'RepoConfigEnableAnonymousGitAccessAuditEntry' }
    | { __typename: 'RepoConfigEnableCollaboratorsOnlyAuditEntry' }
    | { __typename: 'RepoConfigEnableContributorsOnlyAuditEntry' }
    | { __typename: 'RepoConfigEnableSockpuppetDisallowedAuditEntry' }
    | { __typename: 'RepoConfigLockAnonymousGitAccessAuditEntry' }
    | { __typename: 'RepoConfigUnlockAnonymousGitAccessAuditEntry' }
    | { __typename: 'RepoCreateAuditEntry' }
    | { __typename: 'RepoDestroyAuditEntry' }
    | { __typename: 'RepoRemoveMemberAuditEntry' }
    | { __typename: 'RepoRemoveTopicAuditEntry' }
    | { __typename: 'Repository' }
    | { __typename: 'RepositoryCustomProperty' }
    | { __typename: 'RepositoryInvitation' }
    | { __typename: 'RepositoryMigration' }
    | { __typename: 'RepositoryRule' }
    | { __typename: 'RepositoryRuleset' }
    | { __typename: 'RepositoryRulesetBypassActor' }
    | { __typename: 'RepositoryTopic' }
    | { __typename: 'RepositoryVisibilityChangeDisableAuditEntry' }
    | { __typename: 'RepositoryVisibilityChangeEnableAuditEntry' }
    | { __typename: 'RepositoryVulnerabilityAlert' }
    | { __typename: 'ReviewDismissalAllowance' }
    | { __typename: 'ReviewDismissedEvent' }
    | { __typename: 'ReviewRequest' }
    | { __typename: 'ReviewRequestRemovedEvent' }
    | { __typename: 'ReviewRequestedEvent' }
    | { __typename: 'SavedReply' }
    | { __typename: 'SecurityAdvisory' }
    | { __typename: 'SponsorsActivity' }
    | { __typename: 'SponsorsListing' }
    | { __typename: 'SponsorsListingFeaturedItem' }
    | { __typename: 'SponsorsTier' }
    | { __typename: 'Sponsorship' }
    | { __typename: 'SponsorshipNewsletter' }
    | { __typename: 'Status' }
    | { __typename: 'StatusCheckRollup' }
    | { __typename: 'StatusContext' }
    | { __typename: 'SubIssueAddedEvent' }
    | { __typename: 'SubIssueRemovedEvent' }
    | { __typename: 'SubscribedEvent' }
    | { __typename: 'Tag' }
    | { __typename: 'Team' }
    | { __typename: 'TeamAddMemberAuditEntry' }
    | { __typename: 'TeamAddRepositoryAuditEntry' }
    | { __typename: 'TeamChangeParentTeamAuditEntry' }
    | { __typename: 'TeamRemoveMemberAuditEntry' }
    | { __typename: 'TeamRemoveRepositoryAuditEntry' }
    | { __typename: 'Topic' }
    | { __typename: 'TransferredEvent' }
    | { __typename: 'Tree' }
    | { __typename: 'UnassignedEvent' }
    | { __typename: 'UnlabeledEvent' }
    | { __typename: 'UnlockedEvent' }
    | { __typename: 'UnmarkedAsDuplicateEvent' }
    | { __typename: 'UnpinnedEvent' }
    | { __typename: 'UnsubscribedEvent' }
    | { __typename: 'User' }
    | { __typename: 'UserBlockedEvent' }
    | { __typename: 'UserContentEdit' }
    | { __typename: 'UserList' }
    | { __typename: 'UserNamespaceRepository' }
    | { __typename: 'UserStatus' }
    | { __typename: 'VerifiableDomain' }
    | { __typename: 'Workflow' }
    | { __typename: 'WorkflowRun' }
    | { __typename: 'WorkflowRunFile' }
   | null };

export type PendingReviewQueryVariables = Exact<{
  owner: string;
  name: string;
  number: number;
  login: string;
}>;


export type PendingReviewQuery = { rateLimit: { cost: number, limit: number, remaining: number, used: number, resetAt: string } | null, repository: { pullRequest: { reviews: { nodes: Array<{ id: string, commit: { oid: string } | null, comments: { totalCount: number } } | null> | null } | null } | null } | null };

export type PullCommitsQueryVariables = Exact<{
  ids: Array<string> | string;
}>;


export type PullCommitsQuery = { rateLimit: { cost: number, limit: number, remaining: number, used: number, resetAt: string } | null, nodes: Array<
    | { __typename: 'AddedToMergeQueueEvent' }
    | { __typename: 'AddedToProjectEvent' }
    | { __typename: 'AddedToProjectV2Event' }
    | { __typename: 'AddedToStackEvent' }
    | { __typename: 'App' }
    | { __typename: 'AssignedEvent' }
    | { __typename: 'AutoMergeDisabledEvent' }
    | { __typename: 'AutoMergeEnabledEvent' }
    | { __typename: 'AutoRebaseEnabledEvent' }
    | { __typename: 'AutoSquashEnabledEvent' }
    | { __typename: 'AutomaticBaseChangeFailedEvent' }
    | { __typename: 'AutomaticBaseChangeSucceededEvent' }
    | { __typename: 'BaseRefChangedEvent' }
    | { __typename: 'BaseRefDeletedEvent' }
    | { __typename: 'BaseRefForcePushedEvent' }
    | { __typename: 'Blob' }
    | { __typename: 'BlockedByAddedEvent' }
    | { __typename: 'BlockedByRemovedEvent' }
    | { __typename: 'BlockingAddedEvent' }
    | { __typename: 'BlockingRemovedEvent' }
    | { __typename: 'Bot' }
    | { __typename: 'BranchProtectionRule' }
    | { __typename: 'BypassForcePushAllowance' }
    | { __typename: 'BypassPullRequestAllowance' }
    | { __typename: 'CWE' }
    | { __typename: 'CheckRun' }
    | { __typename: 'CheckSuite' }
    | { __typename: 'ClosedEvent' }
    | { __typename: 'CodeOfConduct' }
    | { __typename: 'CommentDeletedEvent' }
    | { __typename: 'Commit' }
    | { __typename: 'CommitComment' }
    | { __typename: 'CommitCommentThread' }
    | { __typename: 'Comparison' }
    | { __typename: 'ConnectedEvent' }
    | { __typename: 'ConvertToDraftEvent' }
    | { __typename: 'ConvertedFromDraftEvent' }
    | { __typename: 'ConvertedNoteToIssueEvent' }
    | { __typename: 'ConvertedToDiscussionEvent' }
    | { __typename: 'CrossReferencedEvent' }
    | { __typename: 'DemilestonedEvent' }
    | { __typename: 'DependencyGraphManifest' }
    | { __typename: 'DeployKey' }
    | { __typename: 'DeployedEvent' }
    | { __typename: 'Deployment' }
    | { __typename: 'DeploymentEnvironmentChangedEvent' }
    | { __typename: 'DeploymentReview' }
    | { __typename: 'DeploymentStatus' }
    | { __typename: 'DisconnectedEvent' }
    | { __typename: 'Discussion' }
    | { __typename: 'DiscussionCategory' }
    | { __typename: 'DiscussionComment' }
    | { __typename: 'DiscussionPoll' }
    | { __typename: 'DiscussionPollOption' }
    | { __typename: 'DraftIssue' }
    | { __typename: 'Enterprise' }
    | { __typename: 'EnterpriseAdministratorInvitation' }
    | { __typename: 'EnterpriseIdentityProvider' }
    | { __typename: 'EnterpriseMemberInvitation' }
    | { __typename: 'EnterpriseRepositoryInfo' }
    | { __typename: 'EnterpriseServerInstallation' }
    | { __typename: 'EnterpriseServerUserAccount' }
    | { __typename: 'EnterpriseServerUserAccountEmail' }
    | { __typename: 'EnterpriseServerUserAccountsUpload' }
    | { __typename: 'EnterpriseTeam' }
    | { __typename: 'EnterpriseUserAccount' }
    | { __typename: 'Environment' }
    | { __typename: 'ExternalIdentity' }
    | { __typename: 'Gist' }
    | { __typename: 'GistComment' }
    | { __typename: 'HeadRefDeletedEvent' }
    | { __typename: 'HeadRefForcePushedEvent' }
    | { __typename: 'HeadRefRestoredEvent' }
    | { __typename: 'IpAllowListEntry' }
    | { __typename: 'Issue' }
    | { __typename: 'IssueComment' }
    | { __typename: 'IssueCommentPinnedEvent' }
    | { __typename: 'IssueCommentUnpinnedEvent' }
    | { __typename: 'IssueFieldAddedEvent' }
    | { __typename: 'IssueFieldChangedEvent' }
    | { __typename: 'IssueFieldDate' }
    | { __typename: 'IssueFieldDateValue' }
    | { __typename: 'IssueFieldMultiSelect' }
    | { __typename: 'IssueFieldMultiSelectValue' }
    | { __typename: 'IssueFieldNumber' }
    | { __typename: 'IssueFieldNumberValue' }
    | { __typename: 'IssueFieldRemovedEvent' }
    | { __typename: 'IssueFieldSingleSelect' }
    | { __typename: 'IssueFieldSingleSelectOption' }
    | { __typename: 'IssueFieldSingleSelectValue' }
    | { __typename: 'IssueFieldText' }
    | { __typename: 'IssueFieldTextValue' }
    | { __typename: 'IssueType' }
    | { __typename: 'IssueTypeAddedEvent' }
    | { __typename: 'IssueTypeChangedEvent' }
    | { __typename: 'IssueTypeRemovedEvent' }
    | { __typename: 'Label' }
    | { __typename: 'LabeledEvent' }
    | { __typename: 'Language' }
    | { __typename: 'License' }
    | { __typename: 'LinkedBranch' }
    | { __typename: 'LockedEvent' }
    | { __typename: 'Mannequin' }
    | { __typename: 'MarkedAsDuplicateEvent' }
    | { __typename: 'MarketplaceCategory' }
    | { __typename: 'MarketplaceListing' }
    | { __typename: 'MemberFeatureRequestNotification' }
    | { __typename: 'MembersCanDeleteReposClearAuditEntry' }
    | { __typename: 'MembersCanDeleteReposDisableAuditEntry' }
    | { __typename: 'MembersCanDeleteReposEnableAuditEntry' }
    | { __typename: 'MentionedEvent' }
    | { __typename: 'MergeQueue' }
    | { __typename: 'MergeQueueEntry' }
    | { __typename: 'MergedEvent' }
    | { __typename: 'MigrationSource' }
    | { __typename: 'Milestone' }
    | { __typename: 'MilestonedEvent' }
    | { __typename: 'MovedColumnsInProjectEvent' }
    | { __typename: 'OIDCProvider' }
    | { __typename: 'OauthApplicationCreateAuditEntry' }
    | { __typename: 'OrgAddBillingManagerAuditEntry' }
    | { __typename: 'OrgAddMemberAuditEntry' }
    | { __typename: 'OrgBlockUserAuditEntry' }
    | { __typename: 'OrgConfigDisableCollaboratorsOnlyAuditEntry' }
    | { __typename: 'OrgConfigEnableCollaboratorsOnlyAuditEntry' }
    | { __typename: 'OrgCreateAuditEntry' }
    | { __typename: 'OrgDisableOauthAppRestrictionsAuditEntry' }
    | { __typename: 'OrgDisableSamlAuditEntry' }
    | { __typename: 'OrgDisableTwoFactorRequirementAuditEntry' }
    | { __typename: 'OrgEnableOauthAppRestrictionsAuditEntry' }
    | { __typename: 'OrgEnableSamlAuditEntry' }
    | { __typename: 'OrgEnableTwoFactorRequirementAuditEntry' }
    | { __typename: 'OrgInviteMemberAuditEntry' }
    | { __typename: 'OrgInviteToBusinessAuditEntry' }
    | { __typename: 'OrgOauthAppAccessApprovedAuditEntry' }
    | { __typename: 'OrgOauthAppAccessBlockedAuditEntry' }
    | { __typename: 'OrgOauthAppAccessDeniedAuditEntry' }
    | { __typename: 'OrgOauthAppAccessRequestedAuditEntry' }
    | { __typename: 'OrgOauthAppAccessUnblockedAuditEntry' }
    | { __typename: 'OrgRemoveBillingManagerAuditEntry' }
    | { __typename: 'OrgRemoveMemberAuditEntry' }
    | { __typename: 'OrgRemoveOutsideCollaboratorAuditEntry' }
    | { __typename: 'OrgRestoreMemberAuditEntry' }
    | { __typename: 'OrgUnblockUserAuditEntry' }
    | { __typename: 'OrgUpdateDefaultRepositoryPermissionAuditEntry' }
    | { __typename: 'OrgUpdateMemberAuditEntry' }
    | { __typename: 'OrgUpdateMemberRepositoryCreationPermissionAuditEntry' }
    | { __typename: 'OrgUpdateMemberRepositoryInvitationPermissionAuditEntry' }
    | { __typename: 'Organization' }
    | { __typename: 'OrganizationIdentityProvider' }
    | { __typename: 'OrganizationInvitation' }
    | { __typename: 'OrganizationMigration' }
    | { __typename: 'Package' }
    | { __typename: 'PackageFile' }
    | { __typename: 'PackageTag' }
    | { __typename: 'PackageVersion' }
    | { __typename: 'ParentIssueAddedEvent' }
    | { __typename: 'ParentIssueRemovedEvent' }
    | { __typename: 'PendingAssigneeSuggestion' }
    | { __typename: 'PendingCloseSuggestion' }
    | { __typename: 'PendingFieldSuggestion' }
    | { __typename: 'PendingLabelSuggestion' }
    | { __typename: 'PendingTypeSuggestion' }
    | { __typename: 'PinnedDiscussion' }
    | { __typename: 'PinnedEnvironment' }
    | { __typename: 'PinnedEvent' }
    | { __typename: 'PinnedIssue' }
    | { __typename: 'PinnedIssueComment' }
    | { __typename: 'PrivateRepositoryForkingDisableAuditEntry' }
    | { __typename: 'PrivateRepositoryForkingEnableAuditEntry' }
    | { __typename: 'Project' }
    | { __typename: 'ProjectCard' }
    | { __typename: 'ProjectColumn' }
    | { __typename: 'ProjectV2' }
    | { __typename: 'ProjectV2Field' }
    | { __typename: 'ProjectV2Item' }
    | { __typename: 'ProjectV2ItemFieldDateValue' }
    | { __typename: 'ProjectV2ItemFieldIterationValue' }
    | { __typename: 'ProjectV2ItemFieldMultiSelectValue' }
    | { __typename: 'ProjectV2ItemFieldNumberValue' }
    | { __typename: 'ProjectV2ItemFieldSingleSelectValue' }
    | { __typename: 'ProjectV2ItemFieldTextValue' }
    | { __typename: 'ProjectV2ItemStatusChangedEvent' }
    | { __typename: 'ProjectV2IterationField' }
    | { __typename: 'ProjectV2MultiSelectField' }
    | { __typename: 'ProjectV2SingleSelectField' }
    | { __typename: 'ProjectV2StatusUpdate' }
    | { __typename: 'ProjectV2View' }
    | { __typename: 'ProjectV2Workflow' }
    | { __typename: 'PublicKey' }
    | { __typename: 'PullRequest', id: string, number: number, headRefOid: string, oldest: { totalCount: number, nodes: Array<{ commit: { id: string, oid: string } } | null> | null }, latest: { nodes: Array<{ commit: { id: string, oid: string } } | null> | null } }
    | { __typename: 'PullRequestCommit' }
    | { __typename: 'PullRequestCommitCommentThread' }
    | { __typename: 'PullRequestReview' }
    | { __typename: 'PullRequestReviewComment' }
    | { __typename: 'PullRequestReviewThread' }
    | { __typename: 'PullRequestStack' }
    | { __typename: 'PullRequestStackEntry' }
    | { __typename: 'PullRequestThread' }
    | { __typename: 'Push' }
    | { __typename: 'PushAllowance' }
    | { __typename: 'Query' }
    | { __typename: 'Reaction' }
    | { __typename: 'ReadyForReviewEvent' }
    | { __typename: 'Ref' }
    | { __typename: 'ReferencedEvent' }
    | { __typename: 'Release' }
    | { __typename: 'ReleaseAsset' }
    | { __typename: 'RemovedFromMergeQueueEvent' }
    | { __typename: 'RemovedFromProjectEvent' }
    | { __typename: 'RemovedFromProjectV2Event' }
    | { __typename: 'RemovedFromStackEvent' }
    | { __typename: 'RenamedTitleEvent' }
    | { __typename: 'ReopenedEvent' }
    | { __typename: 'RepoAccessAuditEntry' }
    | { __typename: 'RepoAddMemberAuditEntry' }
    | { __typename: 'RepoAddTopicAuditEntry' }
    | { __typename: 'RepoArchivedAuditEntry' }
    | { __typename: 'RepoChangeMergeSettingAuditEntry' }
    | { __typename: 'RepoConfigDisableAnonymousGitAccessAuditEntry' }
    | { __typename: 'RepoConfigDisableCollaboratorsOnlyAuditEntry' }
    | { __typename: 'RepoConfigDisableContributorsOnlyAuditEntry' }
    | { __typename: 'RepoConfigDisableSockpuppetDisallowedAuditEntry' }
    | { __typename: 'RepoConfigEnableAnonymousGitAccessAuditEntry' }
    | { __typename: 'RepoConfigEnableCollaboratorsOnlyAuditEntry' }
    | { __typename: 'RepoConfigEnableContributorsOnlyAuditEntry' }
    | { __typename: 'RepoConfigEnableSockpuppetDisallowedAuditEntry' }
    | { __typename: 'RepoConfigLockAnonymousGitAccessAuditEntry' }
    | { __typename: 'RepoConfigUnlockAnonymousGitAccessAuditEntry' }
    | { __typename: 'RepoCreateAuditEntry' }
    | { __typename: 'RepoDestroyAuditEntry' }
    | { __typename: 'RepoRemoveMemberAuditEntry' }
    | { __typename: 'RepoRemoveTopicAuditEntry' }
    | { __typename: 'Repository' }
    | { __typename: 'RepositoryCustomProperty' }
    | { __typename: 'RepositoryInvitation' }
    | { __typename: 'RepositoryMigration' }
    | { __typename: 'RepositoryRule' }
    | { __typename: 'RepositoryRuleset' }
    | { __typename: 'RepositoryRulesetBypassActor' }
    | { __typename: 'RepositoryTopic' }
    | { __typename: 'RepositoryVisibilityChangeDisableAuditEntry' }
    | { __typename: 'RepositoryVisibilityChangeEnableAuditEntry' }
    | { __typename: 'RepositoryVulnerabilityAlert' }
    | { __typename: 'ReviewDismissalAllowance' }
    | { __typename: 'ReviewDismissedEvent' }
    | { __typename: 'ReviewRequest' }
    | { __typename: 'ReviewRequestRemovedEvent' }
    | { __typename: 'ReviewRequestedEvent' }
    | { __typename: 'SavedReply' }
    | { __typename: 'SecurityAdvisory' }
    | { __typename: 'SponsorsActivity' }
    | { __typename: 'SponsorsListing' }
    | { __typename: 'SponsorsListingFeaturedItem' }
    | { __typename: 'SponsorsTier' }
    | { __typename: 'Sponsorship' }
    | { __typename: 'SponsorshipNewsletter' }
    | { __typename: 'Status' }
    | { __typename: 'StatusCheckRollup' }
    | { __typename: 'StatusContext' }
    | { __typename: 'SubIssueAddedEvent' }
    | { __typename: 'SubIssueRemovedEvent' }
    | { __typename: 'SubscribedEvent' }
    | { __typename: 'Tag' }
    | { __typename: 'Team' }
    | { __typename: 'TeamAddMemberAuditEntry' }
    | { __typename: 'TeamAddRepositoryAuditEntry' }
    | { __typename: 'TeamChangeParentTeamAuditEntry' }
    | { __typename: 'TeamRemoveMemberAuditEntry' }
    | { __typename: 'TeamRemoveRepositoryAuditEntry' }
    | { __typename: 'Topic' }
    | { __typename: 'TransferredEvent' }
    | { __typename: 'Tree' }
    | { __typename: 'UnassignedEvent' }
    | { __typename: 'UnlabeledEvent' }
    | { __typename: 'UnlockedEvent' }
    | { __typename: 'UnmarkedAsDuplicateEvent' }
    | { __typename: 'UnpinnedEvent' }
    | { __typename: 'UnsubscribedEvent' }
    | { __typename: 'User' }
    | { __typename: 'UserBlockedEvent' }
    | { __typename: 'UserContentEdit' }
    | { __typename: 'UserList' }
    | { __typename: 'UserNamespaceRepository' }
    | { __typename: 'UserStatus' }
    | { __typename: 'VerifiableDomain' }
    | { __typename: 'Workflow' }
    | { __typename: 'WorkflowRun' }
    | { __typename: 'WorkflowRunFile' }
   | null> };

export type PullRequestQueryVariables = Exact<{
  owner: string;
  name: string;
  number: number;
  filesFirst: number;
  filesAfter: string | null | undefined;
}>;


export type PullRequestQuery = { repository: { pullRequest: { id: string, number: number, title: string, url: string, state: PullRequestState, isDraft: boolean, updatedAt: string, baseRefName: string, baseRefOid: string, headRefName: string, headRefOid: string, isCrossRepository: boolean, author:
        | { __typename: 'Bot', login: string, avatarUrl: string }
        | { __typename: 'EnterpriseUserAccount', login: string, avatarUrl: string }
        | { __typename: 'Mannequin', login: string, avatarUrl: string }
        | { __typename: 'Organization', login: string, avatarUrl: string }
        | { __typename: 'User', login: string, avatarUrl: string }
       | null, headRepository: { nameWithOwner: string, isFork: boolean } | null, files: { totalCount: number, pageInfo: { hasNextPage: boolean, endCursor: string | null }, nodes: Array<{ path: string, viewerViewedState: FileViewedState } | null> | null } | null } | null } | null };

export type PullRequestCheckQueryVariables = Exact<{
  owner: string;
  name: string;
  number: number;
}>;


export type PullRequestCheckQuery = { rateLimit: { cost: number, limit: number, remaining: number, used: number, resetAt: string } | null, repository: { pullRequest: { updatedAt: string, state: PullRequestState, isDraft: boolean, baseRefName: string, baseRefOid: string, headRefOid: string, reviewDecision: PullRequestReviewDecision | null, mergeStateStatus: MergeStateStatus, changedFiles: number, lastEditedAt: string | null, statusCheckRollup: { state: StatusState } | null, checkCounts: { contexts: { checkRunCountsByState: Array<{ state: CheckRunState, count: number }> | null, statusContextCountsByState: Array<{ state: StatusState, count: number }> | null } } | null, mergeQueueEntry: { state: MergeQueueEntryState, position: number } | null, timelineItems: { updatedAt: string, totalCount: number }, revisionEvents: { filteredCount: number }, commits: { totalCount: number }, reviews: { totalCount: number } | null, submittedReviews: { totalCount: number } | null, reviewThreads: { totalCount: number, nodes: Array<{ isResolved: boolean, comments: { totalCount: number } } | null> | null }, viewerPendingReview: { nodes: Array<{ viewerDidAuthor: boolean, comments: { totalCount: number } } | null> | null } | null, comments: { totalCount: number }, timelineEvents: { filteredCount: number, updatedAt: string } } | null } | null };

export type PullRequestRepositoriesQueryVariables = Exact<{
  owner: string;
  name: string;
  number: number;
}>;


export type PullRequestRepositoriesQuery = { repository: { pullRequest: { isCrossRepository: boolean, baseRepository: { id: string, nameWithOwner: string } | null, headRepository: { id: string, nameWithOwner: string } | null } | null } | null };

export type PullRequestRevisionsQueryVariables = Exact<{
  owner: string;
  name: string;
  number: number;
  login: string;
  first: number;
  timelineAfter: string | null | undefined;
  reviewsAfter: string | null | undefined;
}>;


export type PullRequestRevisionsQuery = { rateLimit: { cost: number, limit: number, remaining: number, used: number, resetAt: string } | null, repository: { pullRequest: { createdAt: string, closed: boolean, closedAt: string | null, merged: boolean, headRefName: string, headRefOid: string, baseRefName: string, headRepository: { name: string, owner:
          | { __typename: 'Organization', login: string }
          | { __typename: 'User', login: string }
         } | null, mergeCommit: { oid: string, parents: { nodes: Array<{ oid: string } | null> | null } } | null, timelineItems: { filteredCount: number, pageInfo: { hasNextPage: boolean, endCursor: string | null }, nodes: Array<
          | { __typename: 'AddedToMergeQueueEvent' }
          | { __typename: 'AddedToProjectEvent' }
          | { __typename: 'AddedToProjectV2Event' }
          | { __typename: 'AddedToStackEvent' }
          | { __typename: 'AssignedEvent' }
          | { __typename: 'AutoMergeDisabledEvent' }
          | { __typename: 'AutoMergeEnabledEvent' }
          | { __typename: 'AutoRebaseEnabledEvent' }
          | { __typename: 'AutoSquashEnabledEvent' }
          | { __typename: 'AutomaticBaseChangeFailedEvent' }
          | { __typename: 'AutomaticBaseChangeSucceededEvent', createdAt: string, oldBase: string, newBase: string }
          | { __typename: 'BaseRefChangedEvent', createdAt: string, previousRefName: string, currentRefName: string }
          | { __typename: 'BaseRefDeletedEvent' }
          | { __typename: 'BaseRefForcePushedEvent', createdAt: string, beforeCommit: { oid: string } | null, afterCommit: { oid: string } | null }
          | { __typename: 'BlockedByAddedEvent' }
          | { __typename: 'BlockedByRemovedEvent' }
          | { __typename: 'BlockingAddedEvent' }
          | { __typename: 'BlockingRemovedEvent' }
          | { __typename: 'ClosedEvent' }
          | { __typename: 'CommentDeletedEvent' }
          | { __typename: 'ConnectedEvent' }
          | { __typename: 'ConvertToDraftEvent' }
          | { __typename: 'ConvertedFromDraftEvent' }
          | { __typename: 'ConvertedNoteToIssueEvent' }
          | { __typename: 'ConvertedToDiscussionEvent' }
          | { __typename: 'CrossReferencedEvent' }
          | { __typename: 'DemilestonedEvent' }
          | { __typename: 'DeployedEvent' }
          | { __typename: 'DeploymentEnvironmentChangedEvent' }
          | { __typename: 'DisconnectedEvent' }
          | { __typename: 'HeadRefDeletedEvent' }
          | { __typename: 'HeadRefForcePushedEvent', createdAt: string, beforeCommit: { oid: string } | null, afterCommit: { oid: string } | null }
          | { __typename: 'HeadRefRestoredEvent' }
          | { __typename: 'IssueComment' }
          | { __typename: 'IssueCommentPinnedEvent' }
          | { __typename: 'IssueCommentUnpinnedEvent' }
          | { __typename: 'IssueFieldAddedEvent' }
          | { __typename: 'IssueFieldChangedEvent' }
          | { __typename: 'IssueFieldRemovedEvent' }
          | { __typename: 'IssueTypeAddedEvent' }
          | { __typename: 'IssueTypeChangedEvent' }
          | { __typename: 'IssueTypeRemovedEvent' }
          | { __typename: 'LabeledEvent' }
          | { __typename: 'LockedEvent' }
          | { __typename: 'MarkedAsDuplicateEvent' }
          | { __typename: 'MentionedEvent' }
          | { __typename: 'MergedEvent' }
          | { __typename: 'MilestonedEvent' }
          | { __typename: 'MovedColumnsInProjectEvent' }
          | { __typename: 'ParentIssueAddedEvent' }
          | { __typename: 'ParentIssueRemovedEvent' }
          | { __typename: 'PinnedEvent' }
          | { __typename: 'ProjectV2ItemStatusChangedEvent' }
          | { __typename: 'PullRequestCommit' }
          | { __typename: 'PullRequestCommitCommentThread' }
          | { __typename: 'PullRequestReview' }
          | { __typename: 'PullRequestReviewThread' }
          | { __typename: 'PullRequestRevisionMarker' }
          | { __typename: 'ReadyForReviewEvent' }
          | { __typename: 'ReferencedEvent' }
          | { __typename: 'RemovedFromMergeQueueEvent' }
          | { __typename: 'RemovedFromProjectEvent' }
          | { __typename: 'RemovedFromProjectV2Event' }
          | { __typename: 'RemovedFromStackEvent' }
          | { __typename: 'RenamedTitleEvent' }
          | { __typename: 'ReopenedEvent' }
          | { __typename: 'ReviewDismissedEvent' }
          | { __typename: 'ReviewRequestRemovedEvent' }
          | { __typename: 'ReviewRequestedEvent' }
          | { __typename: 'SubIssueAddedEvent' }
          | { __typename: 'SubIssueRemovedEvent' }
          | { __typename: 'SubscribedEvent' }
          | { __typename: 'TransferredEvent' }
          | { __typename: 'UnassignedEvent' }
          | { __typename: 'UnlabeledEvent' }
          | { __typename: 'UnlockedEvent' }
          | { __typename: 'UnmarkedAsDuplicateEvent' }
          | { __typename: 'UnpinnedEvent' }
          | { __typename: 'UnsubscribedEvent' }
          | { __typename: 'UserBlockedEvent' }
         | null> | null }, reviews: { totalCount: number, pageInfo: { hasNextPage: boolean, endCursor: string | null }, nodes: Array<{ submittedAt: string | null, commit: { oid: string } | null, author:
            | { __typename: 'Bot', login: string }
            | { __typename: 'EnterpriseUserAccount', login: string }
            | { __typename: 'Mannequin', login: string }
            | { __typename: 'Organization', login: string }
            | { __typename: 'User', login: string }
           | null } | null> | null } | null, viewerLastReview: { nodes: Array<{ submittedAt: string | null, commit: { oid: string } | null } | null> | null } | null, commits: { nodes: Array<{ commit: { oid: string, checkSuites: { nodes: Array<{ createdAt: string, branch: { name: string } | null, push: { previousSha: string | null, nextSha: string | null } | null } | null> | null } | null } } | null> | null } } | null } | null };

export type PullRequestSidebarQueryVariables = Exact<{
  owner: string;
  name: string;
  number: number;
}>;


export type PullRequestSidebarQuery = { rateLimit: { cost: number, limit: number, remaining: number, used: number, resetAt: string } | null, repository: { pullRequest: { isDraft: boolean, labels: { nodes: Array<{ name: string, color: string } | null> | null } | null, reviewRequests: { nodes: Array<{ requestedReviewer:
            | { __typename: 'Bot', login: string }
            | { __typename: 'EnterpriseTeam', slug: string }
            | { __typename: 'Mannequin', login: string }
            | { __typename: 'Team', combinedSlug: string }
            | { __typename: 'User', login: string }
           | null } | null> | null } | null, latestReviews: { nodes: Array<{ state: PullRequestReviewState, author:
            | { __typename: 'Bot', login: string }
            | { __typename: 'EnterpriseUserAccount', login: string }
            | { __typename: 'Mannequin', login: string }
            | { __typename: 'Organization', login: string }
            | { __typename: 'User', login: string }
           | null } | null> | null } | null, assignees: { nodes: Array<{ __typename: 'User', login: string } | null> | null } } | null } | null };

export type PullRequestStatesQueryVariables = Exact<{
  ids: Array<string> | string;
}>;


export type PullRequestStatesQuery = { rateLimit: { cost: number, limit: number, remaining: number, used: number, resetAt: string } | null, nodes: Array<
    | { __typename: 'AddedToMergeQueueEvent' }
    | { __typename: 'AddedToProjectEvent' }
    | { __typename: 'AddedToProjectV2Event' }
    | { __typename: 'AddedToStackEvent' }
    | { __typename: 'App' }
    | { __typename: 'AssignedEvent' }
    | { __typename: 'AutoMergeDisabledEvent' }
    | { __typename: 'AutoMergeEnabledEvent' }
    | { __typename: 'AutoRebaseEnabledEvent' }
    | { __typename: 'AutoSquashEnabledEvent' }
    | { __typename: 'AutomaticBaseChangeFailedEvent' }
    | { __typename: 'AutomaticBaseChangeSucceededEvent' }
    | { __typename: 'BaseRefChangedEvent' }
    | { __typename: 'BaseRefDeletedEvent' }
    | { __typename: 'BaseRefForcePushedEvent' }
    | { __typename: 'Blob' }
    | { __typename: 'BlockedByAddedEvent' }
    | { __typename: 'BlockedByRemovedEvent' }
    | { __typename: 'BlockingAddedEvent' }
    | { __typename: 'BlockingRemovedEvent' }
    | { __typename: 'Bot' }
    | { __typename: 'BranchProtectionRule' }
    | { __typename: 'BypassForcePushAllowance' }
    | { __typename: 'BypassPullRequestAllowance' }
    | { __typename: 'CWE' }
    | { __typename: 'CheckRun' }
    | { __typename: 'CheckSuite' }
    | { __typename: 'ClosedEvent' }
    | { __typename: 'CodeOfConduct' }
    | { __typename: 'CommentDeletedEvent' }
    | { __typename: 'Commit' }
    | { __typename: 'CommitComment' }
    | { __typename: 'CommitCommentThread' }
    | { __typename: 'Comparison' }
    | { __typename: 'ConnectedEvent' }
    | { __typename: 'ConvertToDraftEvent' }
    | { __typename: 'ConvertedFromDraftEvent' }
    | { __typename: 'ConvertedNoteToIssueEvent' }
    | { __typename: 'ConvertedToDiscussionEvent' }
    | { __typename: 'CrossReferencedEvent' }
    | { __typename: 'DemilestonedEvent' }
    | { __typename: 'DependencyGraphManifest' }
    | { __typename: 'DeployKey' }
    | { __typename: 'DeployedEvent' }
    | { __typename: 'Deployment' }
    | { __typename: 'DeploymentEnvironmentChangedEvent' }
    | { __typename: 'DeploymentReview' }
    | { __typename: 'DeploymentStatus' }
    | { __typename: 'DisconnectedEvent' }
    | { __typename: 'Discussion' }
    | { __typename: 'DiscussionCategory' }
    | { __typename: 'DiscussionComment' }
    | { __typename: 'DiscussionPoll' }
    | { __typename: 'DiscussionPollOption' }
    | { __typename: 'DraftIssue' }
    | { __typename: 'Enterprise' }
    | { __typename: 'EnterpriseAdministratorInvitation' }
    | { __typename: 'EnterpriseIdentityProvider' }
    | { __typename: 'EnterpriseMemberInvitation' }
    | { __typename: 'EnterpriseRepositoryInfo' }
    | { __typename: 'EnterpriseServerInstallation' }
    | { __typename: 'EnterpriseServerUserAccount' }
    | { __typename: 'EnterpriseServerUserAccountEmail' }
    | { __typename: 'EnterpriseServerUserAccountsUpload' }
    | { __typename: 'EnterpriseTeam' }
    | { __typename: 'EnterpriseUserAccount' }
    | { __typename: 'Environment' }
    | { __typename: 'ExternalIdentity' }
    | { __typename: 'Gist' }
    | { __typename: 'GistComment' }
    | { __typename: 'HeadRefDeletedEvent' }
    | { __typename: 'HeadRefForcePushedEvent' }
    | { __typename: 'HeadRefRestoredEvent' }
    | { __typename: 'IpAllowListEntry' }
    | { __typename: 'Issue' }
    | { __typename: 'IssueComment' }
    | { __typename: 'IssueCommentPinnedEvent' }
    | { __typename: 'IssueCommentUnpinnedEvent' }
    | { __typename: 'IssueFieldAddedEvent' }
    | { __typename: 'IssueFieldChangedEvent' }
    | { __typename: 'IssueFieldDate' }
    | { __typename: 'IssueFieldDateValue' }
    | { __typename: 'IssueFieldMultiSelect' }
    | { __typename: 'IssueFieldMultiSelectValue' }
    | { __typename: 'IssueFieldNumber' }
    | { __typename: 'IssueFieldNumberValue' }
    | { __typename: 'IssueFieldRemovedEvent' }
    | { __typename: 'IssueFieldSingleSelect' }
    | { __typename: 'IssueFieldSingleSelectOption' }
    | { __typename: 'IssueFieldSingleSelectValue' }
    | { __typename: 'IssueFieldText' }
    | { __typename: 'IssueFieldTextValue' }
    | { __typename: 'IssueType' }
    | { __typename: 'IssueTypeAddedEvent' }
    | { __typename: 'IssueTypeChangedEvent' }
    | { __typename: 'IssueTypeRemovedEvent' }
    | { __typename: 'Label' }
    | { __typename: 'LabeledEvent' }
    | { __typename: 'Language' }
    | { __typename: 'License' }
    | { __typename: 'LinkedBranch' }
    | { __typename: 'LockedEvent' }
    | { __typename: 'Mannequin' }
    | { __typename: 'MarkedAsDuplicateEvent' }
    | { __typename: 'MarketplaceCategory' }
    | { __typename: 'MarketplaceListing' }
    | { __typename: 'MemberFeatureRequestNotification' }
    | { __typename: 'MembersCanDeleteReposClearAuditEntry' }
    | { __typename: 'MembersCanDeleteReposDisableAuditEntry' }
    | { __typename: 'MembersCanDeleteReposEnableAuditEntry' }
    | { __typename: 'MentionedEvent' }
    | { __typename: 'MergeQueue' }
    | { __typename: 'MergeQueueEntry' }
    | { __typename: 'MergedEvent' }
    | { __typename: 'MigrationSource' }
    | { __typename: 'Milestone' }
    | { __typename: 'MilestonedEvent' }
    | { __typename: 'MovedColumnsInProjectEvent' }
    | { __typename: 'OIDCProvider' }
    | { __typename: 'OauthApplicationCreateAuditEntry' }
    | { __typename: 'OrgAddBillingManagerAuditEntry' }
    | { __typename: 'OrgAddMemberAuditEntry' }
    | { __typename: 'OrgBlockUserAuditEntry' }
    | { __typename: 'OrgConfigDisableCollaboratorsOnlyAuditEntry' }
    | { __typename: 'OrgConfigEnableCollaboratorsOnlyAuditEntry' }
    | { __typename: 'OrgCreateAuditEntry' }
    | { __typename: 'OrgDisableOauthAppRestrictionsAuditEntry' }
    | { __typename: 'OrgDisableSamlAuditEntry' }
    | { __typename: 'OrgDisableTwoFactorRequirementAuditEntry' }
    | { __typename: 'OrgEnableOauthAppRestrictionsAuditEntry' }
    | { __typename: 'OrgEnableSamlAuditEntry' }
    | { __typename: 'OrgEnableTwoFactorRequirementAuditEntry' }
    | { __typename: 'OrgInviteMemberAuditEntry' }
    | { __typename: 'OrgInviteToBusinessAuditEntry' }
    | { __typename: 'OrgOauthAppAccessApprovedAuditEntry' }
    | { __typename: 'OrgOauthAppAccessBlockedAuditEntry' }
    | { __typename: 'OrgOauthAppAccessDeniedAuditEntry' }
    | { __typename: 'OrgOauthAppAccessRequestedAuditEntry' }
    | { __typename: 'OrgOauthAppAccessUnblockedAuditEntry' }
    | { __typename: 'OrgRemoveBillingManagerAuditEntry' }
    | { __typename: 'OrgRemoveMemberAuditEntry' }
    | { __typename: 'OrgRemoveOutsideCollaboratorAuditEntry' }
    | { __typename: 'OrgRestoreMemberAuditEntry' }
    | { __typename: 'OrgUnblockUserAuditEntry' }
    | { __typename: 'OrgUpdateDefaultRepositoryPermissionAuditEntry' }
    | { __typename: 'OrgUpdateMemberAuditEntry' }
    | { __typename: 'OrgUpdateMemberRepositoryCreationPermissionAuditEntry' }
    | { __typename: 'OrgUpdateMemberRepositoryInvitationPermissionAuditEntry' }
    | { __typename: 'Organization' }
    | { __typename: 'OrganizationIdentityProvider' }
    | { __typename: 'OrganizationInvitation' }
    | { __typename: 'OrganizationMigration' }
    | { __typename: 'Package' }
    | { __typename: 'PackageFile' }
    | { __typename: 'PackageTag' }
    | { __typename: 'PackageVersion' }
    | { __typename: 'ParentIssueAddedEvent' }
    | { __typename: 'ParentIssueRemovedEvent' }
    | { __typename: 'PendingAssigneeSuggestion' }
    | { __typename: 'PendingCloseSuggestion' }
    | { __typename: 'PendingFieldSuggestion' }
    | { __typename: 'PendingLabelSuggestion' }
    | { __typename: 'PendingTypeSuggestion' }
    | { __typename: 'PinnedDiscussion' }
    | { __typename: 'PinnedEnvironment' }
    | { __typename: 'PinnedEvent' }
    | { __typename: 'PinnedIssue' }
    | { __typename: 'PinnedIssueComment' }
    | { __typename: 'PrivateRepositoryForkingDisableAuditEntry' }
    | { __typename: 'PrivateRepositoryForkingEnableAuditEntry' }
    | { __typename: 'Project' }
    | { __typename: 'ProjectCard' }
    | { __typename: 'ProjectColumn' }
    | { __typename: 'ProjectV2' }
    | { __typename: 'ProjectV2Field' }
    | { __typename: 'ProjectV2Item' }
    | { __typename: 'ProjectV2ItemFieldDateValue' }
    | { __typename: 'ProjectV2ItemFieldIterationValue' }
    | { __typename: 'ProjectV2ItemFieldMultiSelectValue' }
    | { __typename: 'ProjectV2ItemFieldNumberValue' }
    | { __typename: 'ProjectV2ItemFieldSingleSelectValue' }
    | { __typename: 'ProjectV2ItemFieldTextValue' }
    | { __typename: 'ProjectV2ItemStatusChangedEvent' }
    | { __typename: 'ProjectV2IterationField' }
    | { __typename: 'ProjectV2MultiSelectField' }
    | { __typename: 'ProjectV2SingleSelectField' }
    | { __typename: 'ProjectV2StatusUpdate' }
    | { __typename: 'ProjectV2View' }
    | { __typename: 'ProjectV2Workflow' }
    | { __typename: 'PublicKey' }
    | { __typename: 'PullRequest', id: string, title: string, state: PullRequestState, isDraft: boolean }
    | { __typename: 'PullRequestCommit' }
    | { __typename: 'PullRequestCommitCommentThread' }
    | { __typename: 'PullRequestReview' }
    | { __typename: 'PullRequestReviewComment' }
    | { __typename: 'PullRequestReviewThread' }
    | { __typename: 'PullRequestStack' }
    | { __typename: 'PullRequestStackEntry' }
    | { __typename: 'PullRequestThread' }
    | { __typename: 'Push' }
    | { __typename: 'PushAllowance' }
    | { __typename: 'Query' }
    | { __typename: 'Reaction' }
    | { __typename: 'ReadyForReviewEvent' }
    | { __typename: 'Ref' }
    | { __typename: 'ReferencedEvent' }
    | { __typename: 'Release' }
    | { __typename: 'ReleaseAsset' }
    | { __typename: 'RemovedFromMergeQueueEvent' }
    | { __typename: 'RemovedFromProjectEvent' }
    | { __typename: 'RemovedFromProjectV2Event' }
    | { __typename: 'RemovedFromStackEvent' }
    | { __typename: 'RenamedTitleEvent' }
    | { __typename: 'ReopenedEvent' }
    | { __typename: 'RepoAccessAuditEntry' }
    | { __typename: 'RepoAddMemberAuditEntry' }
    | { __typename: 'RepoAddTopicAuditEntry' }
    | { __typename: 'RepoArchivedAuditEntry' }
    | { __typename: 'RepoChangeMergeSettingAuditEntry' }
    | { __typename: 'RepoConfigDisableAnonymousGitAccessAuditEntry' }
    | { __typename: 'RepoConfigDisableCollaboratorsOnlyAuditEntry' }
    | { __typename: 'RepoConfigDisableContributorsOnlyAuditEntry' }
    | { __typename: 'RepoConfigDisableSockpuppetDisallowedAuditEntry' }
    | { __typename: 'RepoConfigEnableAnonymousGitAccessAuditEntry' }
    | { __typename: 'RepoConfigEnableCollaboratorsOnlyAuditEntry' }
    | { __typename: 'RepoConfigEnableContributorsOnlyAuditEntry' }
    | { __typename: 'RepoConfigEnableSockpuppetDisallowedAuditEntry' }
    | { __typename: 'RepoConfigLockAnonymousGitAccessAuditEntry' }
    | { __typename: 'RepoConfigUnlockAnonymousGitAccessAuditEntry' }
    | { __typename: 'RepoCreateAuditEntry' }
    | { __typename: 'RepoDestroyAuditEntry' }
    | { __typename: 'RepoRemoveMemberAuditEntry' }
    | { __typename: 'RepoRemoveTopicAuditEntry' }
    | { __typename: 'Repository' }
    | { __typename: 'RepositoryCustomProperty' }
    | { __typename: 'RepositoryInvitation' }
    | { __typename: 'RepositoryMigration' }
    | { __typename: 'RepositoryRule' }
    | { __typename: 'RepositoryRuleset' }
    | { __typename: 'RepositoryRulesetBypassActor' }
    | { __typename: 'RepositoryTopic' }
    | { __typename: 'RepositoryVisibilityChangeDisableAuditEntry' }
    | { __typename: 'RepositoryVisibilityChangeEnableAuditEntry' }
    | { __typename: 'RepositoryVulnerabilityAlert' }
    | { __typename: 'ReviewDismissalAllowance' }
    | { __typename: 'ReviewDismissedEvent' }
    | { __typename: 'ReviewRequest' }
    | { __typename: 'ReviewRequestRemovedEvent' }
    | { __typename: 'ReviewRequestedEvent' }
    | { __typename: 'SavedReply' }
    | { __typename: 'SecurityAdvisory' }
    | { __typename: 'SponsorsActivity' }
    | { __typename: 'SponsorsListing' }
    | { __typename: 'SponsorsListingFeaturedItem' }
    | { __typename: 'SponsorsTier' }
    | { __typename: 'Sponsorship' }
    | { __typename: 'SponsorshipNewsletter' }
    | { __typename: 'Status' }
    | { __typename: 'StatusCheckRollup' }
    | { __typename: 'StatusContext' }
    | { __typename: 'SubIssueAddedEvent' }
    | { __typename: 'SubIssueRemovedEvent' }
    | { __typename: 'SubscribedEvent' }
    | { __typename: 'Tag' }
    | { __typename: 'Team' }
    | { __typename: 'TeamAddMemberAuditEntry' }
    | { __typename: 'TeamAddRepositoryAuditEntry' }
    | { __typename: 'TeamChangeParentTeamAuditEntry' }
    | { __typename: 'TeamRemoveMemberAuditEntry' }
    | { __typename: 'TeamRemoveRepositoryAuditEntry' }
    | { __typename: 'Topic' }
    | { __typename: 'TransferredEvent' }
    | { __typename: 'Tree' }
    | { __typename: 'UnassignedEvent' }
    | { __typename: 'UnlabeledEvent' }
    | { __typename: 'UnlockedEvent' }
    | { __typename: 'UnmarkedAsDuplicateEvent' }
    | { __typename: 'UnpinnedEvent' }
    | { __typename: 'UnsubscribedEvent' }
    | { __typename: 'User' }
    | { __typename: 'UserBlockedEvent' }
    | { __typename: 'UserContentEdit' }
    | { __typename: 'UserList' }
    | { __typename: 'UserNamespaceRepository' }
    | { __typename: 'UserStatus' }
    | { __typename: 'VerifiableDomain' }
    | { __typename: 'Workflow' }
    | { __typename: 'WorkflowRun' }
    | { __typename: 'WorkflowRunFile' }
   | null> };

export type QueueAroundQueryVariables = Exact<{
  owner: string;
  name: string;
  branch: string;
}>;


export type QueueAroundQuery = { rateLimit: { cost: number, limit: number, remaining: number, used: number, resetAt: string } | null, repository: { defaultBranchRef: { name: string } | null, pullRequests: { nodes: Array<{ baseRefName: string } | null> | null }, mergeQueue: { entries: { nodes: Array<{ pullRequest: { number: number, stackEntry: { stack: { entries: { nodes: Array<{ pullRequest: { number: number, state: PullRequestState } | null } | null> | null } } | null } | null } | null } | null> | null } | null } | null } | null };

export type QueueRemovalQueryVariables = Exact<{
  owner: string;
  name: string;
  number: number;
}>;


export type QueueRemovalQuery = { rateLimit: { cost: number, limit: number, remaining: number, used: number, resetAt: string } | null, repository: { pullRequest: { number: number, title: string, url: string, state: PullRequestState, isInMergeQueue: boolean, timelineItems: { nodes: Array<
          | { __typename: 'AddedToMergeQueueEvent' }
          | { __typename: 'AddedToProjectEvent' }
          | { __typename: 'AddedToProjectV2Event' }
          | { __typename: 'AddedToStackEvent' }
          | { __typename: 'AssignedEvent' }
          | { __typename: 'AutoMergeDisabledEvent' }
          | { __typename: 'AutoMergeEnabledEvent' }
          | { __typename: 'AutoRebaseEnabledEvent' }
          | { __typename: 'AutoSquashEnabledEvent' }
          | { __typename: 'AutomaticBaseChangeFailedEvent' }
          | { __typename: 'AutomaticBaseChangeSucceededEvent' }
          | { __typename: 'BaseRefChangedEvent' }
          | { __typename: 'BaseRefDeletedEvent' }
          | { __typename: 'BaseRefForcePushedEvent' }
          | { __typename: 'BlockedByAddedEvent' }
          | { __typename: 'BlockedByRemovedEvent' }
          | { __typename: 'BlockingAddedEvent' }
          | { __typename: 'BlockingRemovedEvent' }
          | { __typename: 'ClosedEvent' }
          | { __typename: 'CommentDeletedEvent' }
          | { __typename: 'ConnectedEvent' }
          | { __typename: 'ConvertToDraftEvent' }
          | { __typename: 'ConvertedFromDraftEvent' }
          | { __typename: 'ConvertedNoteToIssueEvent' }
          | { __typename: 'ConvertedToDiscussionEvent' }
          | { __typename: 'CrossReferencedEvent' }
          | { __typename: 'DemilestonedEvent' }
          | { __typename: 'DeployedEvent' }
          | { __typename: 'DeploymentEnvironmentChangedEvent' }
          | { __typename: 'DisconnectedEvent' }
          | { __typename: 'HeadRefDeletedEvent' }
          | { __typename: 'HeadRefForcePushedEvent' }
          | { __typename: 'HeadRefRestoredEvent' }
          | { __typename: 'IssueComment' }
          | { __typename: 'IssueCommentPinnedEvent' }
          | { __typename: 'IssueCommentUnpinnedEvent' }
          | { __typename: 'IssueFieldAddedEvent' }
          | { __typename: 'IssueFieldChangedEvent' }
          | { __typename: 'IssueFieldRemovedEvent' }
          | { __typename: 'IssueTypeAddedEvent' }
          | { __typename: 'IssueTypeChangedEvent' }
          | { __typename: 'IssueTypeRemovedEvent' }
          | { __typename: 'LabeledEvent' }
          | { __typename: 'LockedEvent' }
          | { __typename: 'MarkedAsDuplicateEvent' }
          | { __typename: 'MentionedEvent' }
          | { __typename: 'MergedEvent' }
          | { __typename: 'MilestonedEvent' }
          | { __typename: 'MovedColumnsInProjectEvent' }
          | { __typename: 'ParentIssueAddedEvent' }
          | { __typename: 'ParentIssueRemovedEvent' }
          | { __typename: 'PinnedEvent' }
          | { __typename: 'ProjectV2ItemStatusChangedEvent' }
          | { __typename: 'PullRequestCommit' }
          | { __typename: 'PullRequestCommitCommentThread' }
          | { __typename: 'PullRequestReview' }
          | { __typename: 'PullRequestReviewThread' }
          | { __typename: 'PullRequestRevisionMarker' }
          | { __typename: 'ReadyForReviewEvent' }
          | { __typename: 'ReferencedEvent' }
          | { __typename: 'RemovedFromMergeQueueEvent', createdAt: string, reason: string | null, actor:
              | { __typename: 'Bot', login: string }
              | { __typename: 'EnterpriseUserAccount', login: string }
              | { __typename: 'Mannequin', login: string }
              | { __typename: 'Organization', login: string }
              | { __typename: 'User', login: string }
             | null, beforeCommit: { oid: string, statusCheckRollup: { contexts: { nodes: Array<
                    | { __typename: 'CheckRun', name: string, status: CheckStatusState, conclusion: CheckConclusionState | null, detailsUrl: string | null, url: string }
                    | { __typename: 'StatusContext', context: string, state: StatusState, targetUrl: string | null }
                   | null> | null } } | null } | null }
          | { __typename: 'RemovedFromProjectEvent' }
          | { __typename: 'RemovedFromProjectV2Event' }
          | { __typename: 'RemovedFromStackEvent' }
          | { __typename: 'RenamedTitleEvent' }
          | { __typename: 'ReopenedEvent' }
          | { __typename: 'ReviewDismissedEvent' }
          | { __typename: 'ReviewRequestRemovedEvent' }
          | { __typename: 'ReviewRequestedEvent' }
          | { __typename: 'SubIssueAddedEvent' }
          | { __typename: 'SubIssueRemovedEvent' }
          | { __typename: 'SubscribedEvent' }
          | { __typename: 'TransferredEvent' }
          | { __typename: 'UnassignedEvent' }
          | { __typename: 'UnlabeledEvent' }
          | { __typename: 'UnlockedEvent' }
          | { __typename: 'UnmarkedAsDuplicateEvent' }
          | { __typename: 'UnpinnedEvent' }
          | { __typename: 'UnsubscribedEvent' }
          | { __typename: 'UserBlockedEvent' }
         | null> | null } } | null } | null };

type QueueCheck_CheckRun_Fragment = { __typename: 'CheckRun', name: string, status: CheckStatusState, conclusion: CheckConclusionState | null, detailsUrl: string | null, url: string };

type QueueCheck_StatusContext_Fragment = { __typename: 'StatusContext', context: string, state: StatusState, targetUrl: string | null };

export type QueueCheckFragment =
  | QueueCheck_CheckRun_Fragment
  | QueueCheck_StatusContext_Fragment
;

export type QueueViewQueryVariables = Exact<{
  owner: string;
  name: string;
  branch: string;
}>;


export type QueueViewQuery = { rateLimit: { cost: number, limit: number, remaining: number, used: number, resetAt: string } | null, repository: { viewerPermission: RepositoryPermission | null, mergeQueue: { url: string, nextEntryEstimatedTimeToMerge: number | null, configuration: { mergeMethod: PullRequestMergeMethod | null, mergingStrategy: MergeQueueMergingStrategy | null, maximumEntriesToBuild: number | null } | null, entries: { totalCount: number, nodes: Array<{ id: string, position: number, state: MergeQueueEntryState, enqueuedAt: string, estimatedTimeToMerge: number | null, jump: boolean, solo: boolean, enqueuer:
            | { __typename: 'Bot', login: string }
            | { __typename: 'EnterpriseUserAccount', login: string }
            | { __typename: 'Mannequin', login: string }
            | { __typename: 'Organization', login: string }
            | { __typename: 'User', login: string }
          , baseCommit: { oid: string } | null, headCommit: { oid: string, statusCheckRollup: { contexts: { nodes: Array<
                  | { __typename: 'CheckRun', name: string, status: CheckStatusState, conclusion: CheckConclusionState | null, detailsUrl: string | null, url: string }
                  | { __typename: 'StatusContext', context: string, state: StatusState, targetUrl: string | null }
                 | null> | null } } | null } | null, pullRequest: { id: string, number: number, title: string, url: string, headRefOid: string, viewerDidAuthor: boolean, author:
              | { __typename: 'Bot', login: string }
              | { __typename: 'EnterpriseUserAccount', login: string }
              | { __typename: 'Mannequin', login: string }
              | { __typename: 'Organization', login: string }
              | { __typename: 'User', login: string }
             | null } | null } | null> | null } | null } | null } | null };

export type QueueWaitingQueryVariables = Exact<{
  owner: string;
  name: string;
  branch: string;
}>;


export type QueueWaitingQuery = { rateLimit: { cost: number, limit: number, remaining: number, used: number, resetAt: string } | null, repository: { pullRequests: { totalCount: number, nodes: Array<{ id: string, number: number, title: string, url: string, headRefOid: string, isInMergeQueue: boolean, viewerDidAuthor: boolean, reviewDecision: PullRequestReviewDecision | null, author:
          | { __typename: 'Bot', login: string }
          | { __typename: 'EnterpriseUserAccount', login: string }
          | { __typename: 'Mannequin', login: string }
          | { __typename: 'Organization', login: string }
          | { __typename: 'User', login: string }
         | null, statusCheckRollup: { state: StatusState } | null, autoMergeRequest: { enabledAt: string | null, mergeMethod: PullRequestMergeMethod, enabledBy:
            | { __typename: 'Bot', login: string }
            | { __typename: 'EnterpriseUserAccount', login: string }
            | { __typename: 'Mannequin', login: string }
            | { __typename: 'Organization', login: string }
            | { __typename: 'User', login: string }
           | null } | null } | null> | null } } | null };

export type RenderedBodiesQueryVariables = Exact<{
  owner: string;
  name: string;
  number: number;
  description: boolean;
  ids: Array<string> | string;
}>;


export type RenderedBodiesQuery = { rateLimit: { cost: number, limit: number, remaining: number, used: number, resetAt: string } | null, repository: { pullRequest?: { bodyHTML: string } | null } | null, nodes: Array<
    | { __typename: 'AddedToMergeQueueEvent' }
    | { __typename: 'AddedToProjectEvent' }
    | { __typename: 'AddedToProjectV2Event' }
    | { __typename: 'AddedToStackEvent' }
    | { __typename: 'App' }
    | { __typename: 'AssignedEvent' }
    | { __typename: 'AutoMergeDisabledEvent' }
    | { __typename: 'AutoMergeEnabledEvent' }
    | { __typename: 'AutoRebaseEnabledEvent' }
    | { __typename: 'AutoSquashEnabledEvent' }
    | { __typename: 'AutomaticBaseChangeFailedEvent' }
    | { __typename: 'AutomaticBaseChangeSucceededEvent' }
    | { __typename: 'BaseRefChangedEvent' }
    | { __typename: 'BaseRefDeletedEvent' }
    | { __typename: 'BaseRefForcePushedEvent' }
    | { __typename: 'Blob' }
    | { __typename: 'BlockedByAddedEvent' }
    | { __typename: 'BlockedByRemovedEvent' }
    | { __typename: 'BlockingAddedEvent' }
    | { __typename: 'BlockingRemovedEvent' }
    | { __typename: 'Bot' }
    | { __typename: 'BranchProtectionRule' }
    | { __typename: 'BypassForcePushAllowance' }
    | { __typename: 'BypassPullRequestAllowance' }
    | { __typename: 'CWE' }
    | { __typename: 'CheckRun' }
    | { __typename: 'CheckSuite' }
    | { __typename: 'ClosedEvent' }
    | { __typename: 'CodeOfConduct' }
    | { __typename: 'CommentDeletedEvent' }
    | { __typename: 'Commit' }
    | { __typename: 'CommitComment' }
    | { __typename: 'CommitCommentThread' }
    | { __typename: 'Comparison' }
    | { __typename: 'ConnectedEvent' }
    | { __typename: 'ConvertToDraftEvent' }
    | { __typename: 'ConvertedFromDraftEvent' }
    | { __typename: 'ConvertedNoteToIssueEvent' }
    | { __typename: 'ConvertedToDiscussionEvent' }
    | { __typename: 'CrossReferencedEvent' }
    | { __typename: 'DemilestonedEvent' }
    | { __typename: 'DependencyGraphManifest' }
    | { __typename: 'DeployKey' }
    | { __typename: 'DeployedEvent' }
    | { __typename: 'Deployment' }
    | { __typename: 'DeploymentEnvironmentChangedEvent' }
    | { __typename: 'DeploymentReview' }
    | { __typename: 'DeploymentStatus' }
    | { __typename: 'DisconnectedEvent' }
    | { __typename: 'Discussion' }
    | { __typename: 'DiscussionCategory' }
    | { __typename: 'DiscussionComment' }
    | { __typename: 'DiscussionPoll' }
    | { __typename: 'DiscussionPollOption' }
    | { __typename: 'DraftIssue' }
    | { __typename: 'Enterprise' }
    | { __typename: 'EnterpriseAdministratorInvitation' }
    | { __typename: 'EnterpriseIdentityProvider' }
    | { __typename: 'EnterpriseMemberInvitation' }
    | { __typename: 'EnterpriseRepositoryInfo' }
    | { __typename: 'EnterpriseServerInstallation' }
    | { __typename: 'EnterpriseServerUserAccount' }
    | { __typename: 'EnterpriseServerUserAccountEmail' }
    | { __typename: 'EnterpriseServerUserAccountsUpload' }
    | { __typename: 'EnterpriseTeam' }
    | { __typename: 'EnterpriseUserAccount' }
    | { __typename: 'Environment' }
    | { __typename: 'ExternalIdentity' }
    | { __typename: 'Gist' }
    | { __typename: 'GistComment' }
    | { __typename: 'HeadRefDeletedEvent' }
    | { __typename: 'HeadRefForcePushedEvent' }
    | { __typename: 'HeadRefRestoredEvent' }
    | { __typename: 'IpAllowListEntry' }
    | { __typename: 'Issue' }
    | { __typename: 'IssueComment', id: string, bodyHTML: string }
    | { __typename: 'IssueCommentPinnedEvent' }
    | { __typename: 'IssueCommentUnpinnedEvent' }
    | { __typename: 'IssueFieldAddedEvent' }
    | { __typename: 'IssueFieldChangedEvent' }
    | { __typename: 'IssueFieldDate' }
    | { __typename: 'IssueFieldDateValue' }
    | { __typename: 'IssueFieldMultiSelect' }
    | { __typename: 'IssueFieldMultiSelectValue' }
    | { __typename: 'IssueFieldNumber' }
    | { __typename: 'IssueFieldNumberValue' }
    | { __typename: 'IssueFieldRemovedEvent' }
    | { __typename: 'IssueFieldSingleSelect' }
    | { __typename: 'IssueFieldSingleSelectOption' }
    | { __typename: 'IssueFieldSingleSelectValue' }
    | { __typename: 'IssueFieldText' }
    | { __typename: 'IssueFieldTextValue' }
    | { __typename: 'IssueType' }
    | { __typename: 'IssueTypeAddedEvent' }
    | { __typename: 'IssueTypeChangedEvent' }
    | { __typename: 'IssueTypeRemovedEvent' }
    | { __typename: 'Label' }
    | { __typename: 'LabeledEvent' }
    | { __typename: 'Language' }
    | { __typename: 'License' }
    | { __typename: 'LinkedBranch' }
    | { __typename: 'LockedEvent' }
    | { __typename: 'Mannequin' }
    | { __typename: 'MarkedAsDuplicateEvent' }
    | { __typename: 'MarketplaceCategory' }
    | { __typename: 'MarketplaceListing' }
    | { __typename: 'MemberFeatureRequestNotification' }
    | { __typename: 'MembersCanDeleteReposClearAuditEntry' }
    | { __typename: 'MembersCanDeleteReposDisableAuditEntry' }
    | { __typename: 'MembersCanDeleteReposEnableAuditEntry' }
    | { __typename: 'MentionedEvent' }
    | { __typename: 'MergeQueue' }
    | { __typename: 'MergeQueueEntry' }
    | { __typename: 'MergedEvent' }
    | { __typename: 'MigrationSource' }
    | { __typename: 'Milestone' }
    | { __typename: 'MilestonedEvent' }
    | { __typename: 'MovedColumnsInProjectEvent' }
    | { __typename: 'OIDCProvider' }
    | { __typename: 'OauthApplicationCreateAuditEntry' }
    | { __typename: 'OrgAddBillingManagerAuditEntry' }
    | { __typename: 'OrgAddMemberAuditEntry' }
    | { __typename: 'OrgBlockUserAuditEntry' }
    | { __typename: 'OrgConfigDisableCollaboratorsOnlyAuditEntry' }
    | { __typename: 'OrgConfigEnableCollaboratorsOnlyAuditEntry' }
    | { __typename: 'OrgCreateAuditEntry' }
    | { __typename: 'OrgDisableOauthAppRestrictionsAuditEntry' }
    | { __typename: 'OrgDisableSamlAuditEntry' }
    | { __typename: 'OrgDisableTwoFactorRequirementAuditEntry' }
    | { __typename: 'OrgEnableOauthAppRestrictionsAuditEntry' }
    | { __typename: 'OrgEnableSamlAuditEntry' }
    | { __typename: 'OrgEnableTwoFactorRequirementAuditEntry' }
    | { __typename: 'OrgInviteMemberAuditEntry' }
    | { __typename: 'OrgInviteToBusinessAuditEntry' }
    | { __typename: 'OrgOauthAppAccessApprovedAuditEntry' }
    | { __typename: 'OrgOauthAppAccessBlockedAuditEntry' }
    | { __typename: 'OrgOauthAppAccessDeniedAuditEntry' }
    | { __typename: 'OrgOauthAppAccessRequestedAuditEntry' }
    | { __typename: 'OrgOauthAppAccessUnblockedAuditEntry' }
    | { __typename: 'OrgRemoveBillingManagerAuditEntry' }
    | { __typename: 'OrgRemoveMemberAuditEntry' }
    | { __typename: 'OrgRemoveOutsideCollaboratorAuditEntry' }
    | { __typename: 'OrgRestoreMemberAuditEntry' }
    | { __typename: 'OrgUnblockUserAuditEntry' }
    | { __typename: 'OrgUpdateDefaultRepositoryPermissionAuditEntry' }
    | { __typename: 'OrgUpdateMemberAuditEntry' }
    | { __typename: 'OrgUpdateMemberRepositoryCreationPermissionAuditEntry' }
    | { __typename: 'OrgUpdateMemberRepositoryInvitationPermissionAuditEntry' }
    | { __typename: 'Organization' }
    | { __typename: 'OrganizationIdentityProvider' }
    | { __typename: 'OrganizationInvitation' }
    | { __typename: 'OrganizationMigration' }
    | { __typename: 'Package' }
    | { __typename: 'PackageFile' }
    | { __typename: 'PackageTag' }
    | { __typename: 'PackageVersion' }
    | { __typename: 'ParentIssueAddedEvent' }
    | { __typename: 'ParentIssueRemovedEvent' }
    | { __typename: 'PendingAssigneeSuggestion' }
    | { __typename: 'PendingCloseSuggestion' }
    | { __typename: 'PendingFieldSuggestion' }
    | { __typename: 'PendingLabelSuggestion' }
    | { __typename: 'PendingTypeSuggestion' }
    | { __typename: 'PinnedDiscussion' }
    | { __typename: 'PinnedEnvironment' }
    | { __typename: 'PinnedEvent' }
    | { __typename: 'PinnedIssue' }
    | { __typename: 'PinnedIssueComment' }
    | { __typename: 'PrivateRepositoryForkingDisableAuditEntry' }
    | { __typename: 'PrivateRepositoryForkingEnableAuditEntry' }
    | { __typename: 'Project' }
    | { __typename: 'ProjectCard' }
    | { __typename: 'ProjectColumn' }
    | { __typename: 'ProjectV2' }
    | { __typename: 'ProjectV2Field' }
    | { __typename: 'ProjectV2Item' }
    | { __typename: 'ProjectV2ItemFieldDateValue' }
    | { __typename: 'ProjectV2ItemFieldIterationValue' }
    | { __typename: 'ProjectV2ItemFieldMultiSelectValue' }
    | { __typename: 'ProjectV2ItemFieldNumberValue' }
    | { __typename: 'ProjectV2ItemFieldSingleSelectValue' }
    | { __typename: 'ProjectV2ItemFieldTextValue' }
    | { __typename: 'ProjectV2ItemStatusChangedEvent' }
    | { __typename: 'ProjectV2IterationField' }
    | { __typename: 'ProjectV2MultiSelectField' }
    | { __typename: 'ProjectV2SingleSelectField' }
    | { __typename: 'ProjectV2StatusUpdate' }
    | { __typename: 'ProjectV2View' }
    | { __typename: 'ProjectV2Workflow' }
    | { __typename: 'PublicKey' }
    | { __typename: 'PullRequest' }
    | { __typename: 'PullRequestCommit' }
    | { __typename: 'PullRequestCommitCommentThread' }
    | { __typename: 'PullRequestReview', id: string, bodyHTML: string }
    | { __typename: 'PullRequestReviewComment', id: string, bodyHTML: string }
    | { __typename: 'PullRequestReviewThread' }
    | { __typename: 'PullRequestStack' }
    | { __typename: 'PullRequestStackEntry' }
    | { __typename: 'PullRequestThread' }
    | { __typename: 'Push' }
    | { __typename: 'PushAllowance' }
    | { __typename: 'Query' }
    | { __typename: 'Reaction' }
    | { __typename: 'ReadyForReviewEvent' }
    | { __typename: 'Ref' }
    | { __typename: 'ReferencedEvent' }
    | { __typename: 'Release' }
    | { __typename: 'ReleaseAsset' }
    | { __typename: 'RemovedFromMergeQueueEvent' }
    | { __typename: 'RemovedFromProjectEvent' }
    | { __typename: 'RemovedFromProjectV2Event' }
    | { __typename: 'RemovedFromStackEvent' }
    | { __typename: 'RenamedTitleEvent' }
    | { __typename: 'ReopenedEvent' }
    | { __typename: 'RepoAccessAuditEntry' }
    | { __typename: 'RepoAddMemberAuditEntry' }
    | { __typename: 'RepoAddTopicAuditEntry' }
    | { __typename: 'RepoArchivedAuditEntry' }
    | { __typename: 'RepoChangeMergeSettingAuditEntry' }
    | { __typename: 'RepoConfigDisableAnonymousGitAccessAuditEntry' }
    | { __typename: 'RepoConfigDisableCollaboratorsOnlyAuditEntry' }
    | { __typename: 'RepoConfigDisableContributorsOnlyAuditEntry' }
    | { __typename: 'RepoConfigDisableSockpuppetDisallowedAuditEntry' }
    | { __typename: 'RepoConfigEnableAnonymousGitAccessAuditEntry' }
    | { __typename: 'RepoConfigEnableCollaboratorsOnlyAuditEntry' }
    | { __typename: 'RepoConfigEnableContributorsOnlyAuditEntry' }
    | { __typename: 'RepoConfigEnableSockpuppetDisallowedAuditEntry' }
    | { __typename: 'RepoConfigLockAnonymousGitAccessAuditEntry' }
    | { __typename: 'RepoConfigUnlockAnonymousGitAccessAuditEntry' }
    | { __typename: 'RepoCreateAuditEntry' }
    | { __typename: 'RepoDestroyAuditEntry' }
    | { __typename: 'RepoRemoveMemberAuditEntry' }
    | { __typename: 'RepoRemoveTopicAuditEntry' }
    | { __typename: 'Repository' }
    | { __typename: 'RepositoryCustomProperty' }
    | { __typename: 'RepositoryInvitation' }
    | { __typename: 'RepositoryMigration' }
    | { __typename: 'RepositoryRule' }
    | { __typename: 'RepositoryRuleset' }
    | { __typename: 'RepositoryRulesetBypassActor' }
    | { __typename: 'RepositoryTopic' }
    | { __typename: 'RepositoryVisibilityChangeDisableAuditEntry' }
    | { __typename: 'RepositoryVisibilityChangeEnableAuditEntry' }
    | { __typename: 'RepositoryVulnerabilityAlert' }
    | { __typename: 'ReviewDismissalAllowance' }
    | { __typename: 'ReviewDismissedEvent' }
    | { __typename: 'ReviewRequest' }
    | { __typename: 'ReviewRequestRemovedEvent' }
    | { __typename: 'ReviewRequestedEvent' }
    | { __typename: 'SavedReply' }
    | { __typename: 'SecurityAdvisory' }
    | { __typename: 'SponsorsActivity' }
    | { __typename: 'SponsorsListing' }
    | { __typename: 'SponsorsListingFeaturedItem' }
    | { __typename: 'SponsorsTier' }
    | { __typename: 'Sponsorship' }
    | { __typename: 'SponsorshipNewsletter' }
    | { __typename: 'Status' }
    | { __typename: 'StatusCheckRollup' }
    | { __typename: 'StatusContext' }
    | { __typename: 'SubIssueAddedEvent' }
    | { __typename: 'SubIssueRemovedEvent' }
    | { __typename: 'SubscribedEvent' }
    | { __typename: 'Tag' }
    | { __typename: 'Team' }
    | { __typename: 'TeamAddMemberAuditEntry' }
    | { __typename: 'TeamAddRepositoryAuditEntry' }
    | { __typename: 'TeamChangeParentTeamAuditEntry' }
    | { __typename: 'TeamRemoveMemberAuditEntry' }
    | { __typename: 'TeamRemoveRepositoryAuditEntry' }
    | { __typename: 'Topic' }
    | { __typename: 'TransferredEvent' }
    | { __typename: 'Tree' }
    | { __typename: 'UnassignedEvent' }
    | { __typename: 'UnlabeledEvent' }
    | { __typename: 'UnlockedEvent' }
    | { __typename: 'UnmarkedAsDuplicateEvent' }
    | { __typename: 'UnpinnedEvent' }
    | { __typename: 'UnsubscribedEvent' }
    | { __typename: 'User' }
    | { __typename: 'UserBlockedEvent' }
    | { __typename: 'UserContentEdit' }
    | { __typename: 'UserList' }
    | { __typename: 'UserNamespaceRepository' }
    | { __typename: 'UserStatus' }
    | { __typename: 'VerifiableDomain' }
    | { __typename: 'Workflow' }
    | { __typename: 'WorkflowRun' }
    | { __typename: 'WorkflowRunFile' }
   | null> };

export type ResolveReviewThreadMutationVariables = Exact<{
  threadId: string;
}>;


export type ResolveReviewThreadMutation = { resolveReviewThread: { thread: { id: string, isResolved: boolean } | null, now: { id: string, path: string, subjectType: PullRequestReviewThreadSubjectType, diffSide: DiffSide, startDiffSide: DiffSide | null, line: number | null, startLine: number | null, originalLine: number | null, originalStartLine: number | null, isOutdated: boolean, isResolved: boolean, viewerCanReply: boolean, viewerCanResolve: boolean, viewerCanUnresolve: boolean } | null } | null };

export type ReviewCommentQueryVariables = Exact<{
  comment: string;
  thread: string;
}>;


export type ReviewCommentQuery = { rateLimit: { cost: number, limit: number, remaining: number, used: number, resetAt: string } | null, comment:
    | { __typename: 'AddedToMergeQueueEvent' }
    | { __typename: 'AddedToProjectEvent' }
    | { __typename: 'AddedToProjectV2Event' }
    | { __typename: 'AddedToStackEvent' }
    | { __typename: 'App' }
    | { __typename: 'AssignedEvent' }
    | { __typename: 'AutoMergeDisabledEvent' }
    | { __typename: 'AutoMergeEnabledEvent' }
    | { __typename: 'AutoRebaseEnabledEvent' }
    | { __typename: 'AutoSquashEnabledEvent' }
    | { __typename: 'AutomaticBaseChangeFailedEvent' }
    | { __typename: 'AutomaticBaseChangeSucceededEvent' }
    | { __typename: 'BaseRefChangedEvent' }
    | { __typename: 'BaseRefDeletedEvent' }
    | { __typename: 'BaseRefForcePushedEvent' }
    | { __typename: 'Blob' }
    | { __typename: 'BlockedByAddedEvent' }
    | { __typename: 'BlockedByRemovedEvent' }
    | { __typename: 'BlockingAddedEvent' }
    | { __typename: 'BlockingRemovedEvent' }
    | { __typename: 'Bot' }
    | { __typename: 'BranchProtectionRule' }
    | { __typename: 'BypassForcePushAllowance' }
    | { __typename: 'BypassPullRequestAllowance' }
    | { __typename: 'CWE' }
    | { __typename: 'CheckRun' }
    | { __typename: 'CheckSuite' }
    | { __typename: 'ClosedEvent' }
    | { __typename: 'CodeOfConduct' }
    | { __typename: 'CommentDeletedEvent' }
    | { __typename: 'Commit' }
    | { __typename: 'CommitComment' }
    | { __typename: 'CommitCommentThread' }
    | { __typename: 'Comparison' }
    | { __typename: 'ConnectedEvent' }
    | { __typename: 'ConvertToDraftEvent' }
    | { __typename: 'ConvertedFromDraftEvent' }
    | { __typename: 'ConvertedNoteToIssueEvent' }
    | { __typename: 'ConvertedToDiscussionEvent' }
    | { __typename: 'CrossReferencedEvent' }
    | { __typename: 'DemilestonedEvent' }
    | { __typename: 'DependencyGraphManifest' }
    | { __typename: 'DeployKey' }
    | { __typename: 'DeployedEvent' }
    | { __typename: 'Deployment' }
    | { __typename: 'DeploymentEnvironmentChangedEvent' }
    | { __typename: 'DeploymentReview' }
    | { __typename: 'DeploymentStatus' }
    | { __typename: 'DisconnectedEvent' }
    | { __typename: 'Discussion' }
    | { __typename: 'DiscussionCategory' }
    | { __typename: 'DiscussionComment' }
    | { __typename: 'DiscussionPoll' }
    | { __typename: 'DiscussionPollOption' }
    | { __typename: 'DraftIssue' }
    | { __typename: 'Enterprise' }
    | { __typename: 'EnterpriseAdministratorInvitation' }
    | { __typename: 'EnterpriseIdentityProvider' }
    | { __typename: 'EnterpriseMemberInvitation' }
    | { __typename: 'EnterpriseRepositoryInfo' }
    | { __typename: 'EnterpriseServerInstallation' }
    | { __typename: 'EnterpriseServerUserAccount' }
    | { __typename: 'EnterpriseServerUserAccountEmail' }
    | { __typename: 'EnterpriseServerUserAccountsUpload' }
    | { __typename: 'EnterpriseTeam' }
    | { __typename: 'EnterpriseUserAccount' }
    | { __typename: 'Environment' }
    | { __typename: 'ExternalIdentity' }
    | { __typename: 'Gist' }
    | { __typename: 'GistComment' }
    | { __typename: 'HeadRefDeletedEvent' }
    | { __typename: 'HeadRefForcePushedEvent' }
    | { __typename: 'HeadRefRestoredEvent' }
    | { __typename: 'IpAllowListEntry' }
    | { __typename: 'Issue' }
    | { __typename: 'IssueComment' }
    | { __typename: 'IssueCommentPinnedEvent' }
    | { __typename: 'IssueCommentUnpinnedEvent' }
    | { __typename: 'IssueFieldAddedEvent' }
    | { __typename: 'IssueFieldChangedEvent' }
    | { __typename: 'IssueFieldDate' }
    | { __typename: 'IssueFieldDateValue' }
    | { __typename: 'IssueFieldMultiSelect' }
    | { __typename: 'IssueFieldMultiSelectValue' }
    | { __typename: 'IssueFieldNumber' }
    | { __typename: 'IssueFieldNumberValue' }
    | { __typename: 'IssueFieldRemovedEvent' }
    | { __typename: 'IssueFieldSingleSelect' }
    | { __typename: 'IssueFieldSingleSelectOption' }
    | { __typename: 'IssueFieldSingleSelectValue' }
    | { __typename: 'IssueFieldText' }
    | { __typename: 'IssueFieldTextValue' }
    | { __typename: 'IssueType' }
    | { __typename: 'IssueTypeAddedEvent' }
    | { __typename: 'IssueTypeChangedEvent' }
    | { __typename: 'IssueTypeRemovedEvent' }
    | { __typename: 'Label' }
    | { __typename: 'LabeledEvent' }
    | { __typename: 'Language' }
    | { __typename: 'License' }
    | { __typename: 'LinkedBranch' }
    | { __typename: 'LockedEvent' }
    | { __typename: 'Mannequin' }
    | { __typename: 'MarkedAsDuplicateEvent' }
    | { __typename: 'MarketplaceCategory' }
    | { __typename: 'MarketplaceListing' }
    | { __typename: 'MemberFeatureRequestNotification' }
    | { __typename: 'MembersCanDeleteReposClearAuditEntry' }
    | { __typename: 'MembersCanDeleteReposDisableAuditEntry' }
    | { __typename: 'MembersCanDeleteReposEnableAuditEntry' }
    | { __typename: 'MentionedEvent' }
    | { __typename: 'MergeQueue' }
    | { __typename: 'MergeQueueEntry' }
    | { __typename: 'MergedEvent' }
    | { __typename: 'MigrationSource' }
    | { __typename: 'Milestone' }
    | { __typename: 'MilestonedEvent' }
    | { __typename: 'MovedColumnsInProjectEvent' }
    | { __typename: 'OIDCProvider' }
    | { __typename: 'OauthApplicationCreateAuditEntry' }
    | { __typename: 'OrgAddBillingManagerAuditEntry' }
    | { __typename: 'OrgAddMemberAuditEntry' }
    | { __typename: 'OrgBlockUserAuditEntry' }
    | { __typename: 'OrgConfigDisableCollaboratorsOnlyAuditEntry' }
    | { __typename: 'OrgConfigEnableCollaboratorsOnlyAuditEntry' }
    | { __typename: 'OrgCreateAuditEntry' }
    | { __typename: 'OrgDisableOauthAppRestrictionsAuditEntry' }
    | { __typename: 'OrgDisableSamlAuditEntry' }
    | { __typename: 'OrgDisableTwoFactorRequirementAuditEntry' }
    | { __typename: 'OrgEnableOauthAppRestrictionsAuditEntry' }
    | { __typename: 'OrgEnableSamlAuditEntry' }
    | { __typename: 'OrgEnableTwoFactorRequirementAuditEntry' }
    | { __typename: 'OrgInviteMemberAuditEntry' }
    | { __typename: 'OrgInviteToBusinessAuditEntry' }
    | { __typename: 'OrgOauthAppAccessApprovedAuditEntry' }
    | { __typename: 'OrgOauthAppAccessBlockedAuditEntry' }
    | { __typename: 'OrgOauthAppAccessDeniedAuditEntry' }
    | { __typename: 'OrgOauthAppAccessRequestedAuditEntry' }
    | { __typename: 'OrgOauthAppAccessUnblockedAuditEntry' }
    | { __typename: 'OrgRemoveBillingManagerAuditEntry' }
    | { __typename: 'OrgRemoveMemberAuditEntry' }
    | { __typename: 'OrgRemoveOutsideCollaboratorAuditEntry' }
    | { __typename: 'OrgRestoreMemberAuditEntry' }
    | { __typename: 'OrgUnblockUserAuditEntry' }
    | { __typename: 'OrgUpdateDefaultRepositoryPermissionAuditEntry' }
    | { __typename: 'OrgUpdateMemberAuditEntry' }
    | { __typename: 'OrgUpdateMemberRepositoryCreationPermissionAuditEntry' }
    | { __typename: 'OrgUpdateMemberRepositoryInvitationPermissionAuditEntry' }
    | { __typename: 'Organization' }
    | { __typename: 'OrganizationIdentityProvider' }
    | { __typename: 'OrganizationInvitation' }
    | { __typename: 'OrganizationMigration' }
    | { __typename: 'Package' }
    | { __typename: 'PackageFile' }
    | { __typename: 'PackageTag' }
    | { __typename: 'PackageVersion' }
    | { __typename: 'ParentIssueAddedEvent' }
    | { __typename: 'ParentIssueRemovedEvent' }
    | { __typename: 'PendingAssigneeSuggestion' }
    | { __typename: 'PendingCloseSuggestion' }
    | { __typename: 'PendingFieldSuggestion' }
    | { __typename: 'PendingLabelSuggestion' }
    | { __typename: 'PendingTypeSuggestion' }
    | { __typename: 'PinnedDiscussion' }
    | { __typename: 'PinnedEnvironment' }
    | { __typename: 'PinnedEvent' }
    | { __typename: 'PinnedIssue' }
    | { __typename: 'PinnedIssueComment' }
    | { __typename: 'PrivateRepositoryForkingDisableAuditEntry' }
    | { __typename: 'PrivateRepositoryForkingEnableAuditEntry' }
    | { __typename: 'Project' }
    | { __typename: 'ProjectCard' }
    | { __typename: 'ProjectColumn' }
    | { __typename: 'ProjectV2' }
    | { __typename: 'ProjectV2Field' }
    | { __typename: 'ProjectV2Item' }
    | { __typename: 'ProjectV2ItemFieldDateValue' }
    | { __typename: 'ProjectV2ItemFieldIterationValue' }
    | { __typename: 'ProjectV2ItemFieldMultiSelectValue' }
    | { __typename: 'ProjectV2ItemFieldNumberValue' }
    | { __typename: 'ProjectV2ItemFieldSingleSelectValue' }
    | { __typename: 'ProjectV2ItemFieldTextValue' }
    | { __typename: 'ProjectV2ItemStatusChangedEvent' }
    | { __typename: 'ProjectV2IterationField' }
    | { __typename: 'ProjectV2MultiSelectField' }
    | { __typename: 'ProjectV2SingleSelectField' }
    | { __typename: 'ProjectV2StatusUpdate' }
    | { __typename: 'ProjectV2View' }
    | { __typename: 'ProjectV2Workflow' }
    | { __typename: 'PublicKey' }
    | { __typename: 'PullRequest' }
    | { __typename: 'PullRequestCommit' }
    | { __typename: 'PullRequestCommitCommentThread' }
    | { __typename: 'PullRequestReview' }
    | { __typename: 'PullRequestReviewComment', id: string, body: string, state: PullRequestReviewCommentState, lastEditedAt: string | null, viewerDidAuthor: boolean, viewerCanUpdate: boolean, viewerCanDelete: boolean, viewerCannotUpdateReasons: Array<CommentCannotUpdateReason>, author:
        | { __typename: 'Bot', login: string }
        | { __typename: 'EnterpriseUserAccount', login: string }
        | { __typename: 'Mannequin', login: string }
        | { __typename: 'Organization', login: string }
        | { __typename: 'User', login: string }
       | null, editor:
        | { __typename: 'Bot', login: string }
        | { __typename: 'EnterpriseUserAccount', login: string }
        | { __typename: 'Mannequin', login: string }
        | { __typename: 'Organization', login: string }
        | { __typename: 'User', login: string }
       | null, pullRequestReview: { state: PullRequestReviewState, comments: { totalCount: number } } | null }
    | { __typename: 'PullRequestReviewThread' }
    | { __typename: 'PullRequestStack' }
    | { __typename: 'PullRequestStackEntry' }
    | { __typename: 'PullRequestThread' }
    | { __typename: 'Push' }
    | { __typename: 'PushAllowance' }
    | { __typename: 'Query' }
    | { __typename: 'Reaction' }
    | { __typename: 'ReadyForReviewEvent' }
    | { __typename: 'Ref' }
    | { __typename: 'ReferencedEvent' }
    | { __typename: 'Release' }
    | { __typename: 'ReleaseAsset' }
    | { __typename: 'RemovedFromMergeQueueEvent' }
    | { __typename: 'RemovedFromProjectEvent' }
    | { __typename: 'RemovedFromProjectV2Event' }
    | { __typename: 'RemovedFromStackEvent' }
    | { __typename: 'RenamedTitleEvent' }
    | { __typename: 'ReopenedEvent' }
    | { __typename: 'RepoAccessAuditEntry' }
    | { __typename: 'RepoAddMemberAuditEntry' }
    | { __typename: 'RepoAddTopicAuditEntry' }
    | { __typename: 'RepoArchivedAuditEntry' }
    | { __typename: 'RepoChangeMergeSettingAuditEntry' }
    | { __typename: 'RepoConfigDisableAnonymousGitAccessAuditEntry' }
    | { __typename: 'RepoConfigDisableCollaboratorsOnlyAuditEntry' }
    | { __typename: 'RepoConfigDisableContributorsOnlyAuditEntry' }
    | { __typename: 'RepoConfigDisableSockpuppetDisallowedAuditEntry' }
    | { __typename: 'RepoConfigEnableAnonymousGitAccessAuditEntry' }
    | { __typename: 'RepoConfigEnableCollaboratorsOnlyAuditEntry' }
    | { __typename: 'RepoConfigEnableContributorsOnlyAuditEntry' }
    | { __typename: 'RepoConfigEnableSockpuppetDisallowedAuditEntry' }
    | { __typename: 'RepoConfigLockAnonymousGitAccessAuditEntry' }
    | { __typename: 'RepoConfigUnlockAnonymousGitAccessAuditEntry' }
    | { __typename: 'RepoCreateAuditEntry' }
    | { __typename: 'RepoDestroyAuditEntry' }
    | { __typename: 'RepoRemoveMemberAuditEntry' }
    | { __typename: 'RepoRemoveTopicAuditEntry' }
    | { __typename: 'Repository' }
    | { __typename: 'RepositoryCustomProperty' }
    | { __typename: 'RepositoryInvitation' }
    | { __typename: 'RepositoryMigration' }
    | { __typename: 'RepositoryRule' }
    | { __typename: 'RepositoryRuleset' }
    | { __typename: 'RepositoryRulesetBypassActor' }
    | { __typename: 'RepositoryTopic' }
    | { __typename: 'RepositoryVisibilityChangeDisableAuditEntry' }
    | { __typename: 'RepositoryVisibilityChangeEnableAuditEntry' }
    | { __typename: 'RepositoryVulnerabilityAlert' }
    | { __typename: 'ReviewDismissalAllowance' }
    | { __typename: 'ReviewDismissedEvent' }
    | { __typename: 'ReviewRequest' }
    | { __typename: 'ReviewRequestRemovedEvent' }
    | { __typename: 'ReviewRequestedEvent' }
    | { __typename: 'SavedReply' }
    | { __typename: 'SecurityAdvisory' }
    | { __typename: 'SponsorsActivity' }
    | { __typename: 'SponsorsListing' }
    | { __typename: 'SponsorsListingFeaturedItem' }
    | { __typename: 'SponsorsTier' }
    | { __typename: 'Sponsorship' }
    | { __typename: 'SponsorshipNewsletter' }
    | { __typename: 'Status' }
    | { __typename: 'StatusCheckRollup' }
    | { __typename: 'StatusContext' }
    | { __typename: 'SubIssueAddedEvent' }
    | { __typename: 'SubIssueRemovedEvent' }
    | { __typename: 'SubscribedEvent' }
    | { __typename: 'Tag' }
    | { __typename: 'Team' }
    | { __typename: 'TeamAddMemberAuditEntry' }
    | { __typename: 'TeamAddRepositoryAuditEntry' }
    | { __typename: 'TeamChangeParentTeamAuditEntry' }
    | { __typename: 'TeamRemoveMemberAuditEntry' }
    | { __typename: 'TeamRemoveRepositoryAuditEntry' }
    | { __typename: 'Topic' }
    | { __typename: 'TransferredEvent' }
    | { __typename: 'Tree' }
    | { __typename: 'UnassignedEvent' }
    | { __typename: 'UnlabeledEvent' }
    | { __typename: 'UnlockedEvent' }
    | { __typename: 'UnmarkedAsDuplicateEvent' }
    | { __typename: 'UnpinnedEvent' }
    | { __typename: 'UnsubscribedEvent' }
    | { __typename: 'User' }
    | { __typename: 'UserBlockedEvent' }
    | { __typename: 'UserContentEdit' }
    | { __typename: 'UserList' }
    | { __typename: 'UserNamespaceRepository' }
    | { __typename: 'UserStatus' }
    | { __typename: 'VerifiableDomain' }
    | { __typename: 'Workflow' }
    | { __typename: 'WorkflowRun' }
    | { __typename: 'WorkflowRunFile' }
   | null, thread:
    | { __typename: 'AddedToMergeQueueEvent' }
    | { __typename: 'AddedToProjectEvent' }
    | { __typename: 'AddedToProjectV2Event' }
    | { __typename: 'AddedToStackEvent' }
    | { __typename: 'App' }
    | { __typename: 'AssignedEvent' }
    | { __typename: 'AutoMergeDisabledEvent' }
    | { __typename: 'AutoMergeEnabledEvent' }
    | { __typename: 'AutoRebaseEnabledEvent' }
    | { __typename: 'AutoSquashEnabledEvent' }
    | { __typename: 'AutomaticBaseChangeFailedEvent' }
    | { __typename: 'AutomaticBaseChangeSucceededEvent' }
    | { __typename: 'BaseRefChangedEvent' }
    | { __typename: 'BaseRefDeletedEvent' }
    | { __typename: 'BaseRefForcePushedEvent' }
    | { __typename: 'Blob' }
    | { __typename: 'BlockedByAddedEvent' }
    | { __typename: 'BlockedByRemovedEvent' }
    | { __typename: 'BlockingAddedEvent' }
    | { __typename: 'BlockingRemovedEvent' }
    | { __typename: 'Bot' }
    | { __typename: 'BranchProtectionRule' }
    | { __typename: 'BypassForcePushAllowance' }
    | { __typename: 'BypassPullRequestAllowance' }
    | { __typename: 'CWE' }
    | { __typename: 'CheckRun' }
    | { __typename: 'CheckSuite' }
    | { __typename: 'ClosedEvent' }
    | { __typename: 'CodeOfConduct' }
    | { __typename: 'CommentDeletedEvent' }
    | { __typename: 'Commit' }
    | { __typename: 'CommitComment' }
    | { __typename: 'CommitCommentThread' }
    | { __typename: 'Comparison' }
    | { __typename: 'ConnectedEvent' }
    | { __typename: 'ConvertToDraftEvent' }
    | { __typename: 'ConvertedFromDraftEvent' }
    | { __typename: 'ConvertedNoteToIssueEvent' }
    | { __typename: 'ConvertedToDiscussionEvent' }
    | { __typename: 'CrossReferencedEvent' }
    | { __typename: 'DemilestonedEvent' }
    | { __typename: 'DependencyGraphManifest' }
    | { __typename: 'DeployKey' }
    | { __typename: 'DeployedEvent' }
    | { __typename: 'Deployment' }
    | { __typename: 'DeploymentEnvironmentChangedEvent' }
    | { __typename: 'DeploymentReview' }
    | { __typename: 'DeploymentStatus' }
    | { __typename: 'DisconnectedEvent' }
    | { __typename: 'Discussion' }
    | { __typename: 'DiscussionCategory' }
    | { __typename: 'DiscussionComment' }
    | { __typename: 'DiscussionPoll' }
    | { __typename: 'DiscussionPollOption' }
    | { __typename: 'DraftIssue' }
    | { __typename: 'Enterprise' }
    | { __typename: 'EnterpriseAdministratorInvitation' }
    | { __typename: 'EnterpriseIdentityProvider' }
    | { __typename: 'EnterpriseMemberInvitation' }
    | { __typename: 'EnterpriseRepositoryInfo' }
    | { __typename: 'EnterpriseServerInstallation' }
    | { __typename: 'EnterpriseServerUserAccount' }
    | { __typename: 'EnterpriseServerUserAccountEmail' }
    | { __typename: 'EnterpriseServerUserAccountsUpload' }
    | { __typename: 'EnterpriseTeam' }
    | { __typename: 'EnterpriseUserAccount' }
    | { __typename: 'Environment' }
    | { __typename: 'ExternalIdentity' }
    | { __typename: 'Gist' }
    | { __typename: 'GistComment' }
    | { __typename: 'HeadRefDeletedEvent' }
    | { __typename: 'HeadRefForcePushedEvent' }
    | { __typename: 'HeadRefRestoredEvent' }
    | { __typename: 'IpAllowListEntry' }
    | { __typename: 'Issue' }
    | { __typename: 'IssueComment' }
    | { __typename: 'IssueCommentPinnedEvent' }
    | { __typename: 'IssueCommentUnpinnedEvent' }
    | { __typename: 'IssueFieldAddedEvent' }
    | { __typename: 'IssueFieldChangedEvent' }
    | { __typename: 'IssueFieldDate' }
    | { __typename: 'IssueFieldDateValue' }
    | { __typename: 'IssueFieldMultiSelect' }
    | { __typename: 'IssueFieldMultiSelectValue' }
    | { __typename: 'IssueFieldNumber' }
    | { __typename: 'IssueFieldNumberValue' }
    | { __typename: 'IssueFieldRemovedEvent' }
    | { __typename: 'IssueFieldSingleSelect' }
    | { __typename: 'IssueFieldSingleSelectOption' }
    | { __typename: 'IssueFieldSingleSelectValue' }
    | { __typename: 'IssueFieldText' }
    | { __typename: 'IssueFieldTextValue' }
    | { __typename: 'IssueType' }
    | { __typename: 'IssueTypeAddedEvent' }
    | { __typename: 'IssueTypeChangedEvent' }
    | { __typename: 'IssueTypeRemovedEvent' }
    | { __typename: 'Label' }
    | { __typename: 'LabeledEvent' }
    | { __typename: 'Language' }
    | { __typename: 'License' }
    | { __typename: 'LinkedBranch' }
    | { __typename: 'LockedEvent' }
    | { __typename: 'Mannequin' }
    | { __typename: 'MarkedAsDuplicateEvent' }
    | { __typename: 'MarketplaceCategory' }
    | { __typename: 'MarketplaceListing' }
    | { __typename: 'MemberFeatureRequestNotification' }
    | { __typename: 'MembersCanDeleteReposClearAuditEntry' }
    | { __typename: 'MembersCanDeleteReposDisableAuditEntry' }
    | { __typename: 'MembersCanDeleteReposEnableAuditEntry' }
    | { __typename: 'MentionedEvent' }
    | { __typename: 'MergeQueue' }
    | { __typename: 'MergeQueueEntry' }
    | { __typename: 'MergedEvent' }
    | { __typename: 'MigrationSource' }
    | { __typename: 'Milestone' }
    | { __typename: 'MilestonedEvent' }
    | { __typename: 'MovedColumnsInProjectEvent' }
    | { __typename: 'OIDCProvider' }
    | { __typename: 'OauthApplicationCreateAuditEntry' }
    | { __typename: 'OrgAddBillingManagerAuditEntry' }
    | { __typename: 'OrgAddMemberAuditEntry' }
    | { __typename: 'OrgBlockUserAuditEntry' }
    | { __typename: 'OrgConfigDisableCollaboratorsOnlyAuditEntry' }
    | { __typename: 'OrgConfigEnableCollaboratorsOnlyAuditEntry' }
    | { __typename: 'OrgCreateAuditEntry' }
    | { __typename: 'OrgDisableOauthAppRestrictionsAuditEntry' }
    | { __typename: 'OrgDisableSamlAuditEntry' }
    | { __typename: 'OrgDisableTwoFactorRequirementAuditEntry' }
    | { __typename: 'OrgEnableOauthAppRestrictionsAuditEntry' }
    | { __typename: 'OrgEnableSamlAuditEntry' }
    | { __typename: 'OrgEnableTwoFactorRequirementAuditEntry' }
    | { __typename: 'OrgInviteMemberAuditEntry' }
    | { __typename: 'OrgInviteToBusinessAuditEntry' }
    | { __typename: 'OrgOauthAppAccessApprovedAuditEntry' }
    | { __typename: 'OrgOauthAppAccessBlockedAuditEntry' }
    | { __typename: 'OrgOauthAppAccessDeniedAuditEntry' }
    | { __typename: 'OrgOauthAppAccessRequestedAuditEntry' }
    | { __typename: 'OrgOauthAppAccessUnblockedAuditEntry' }
    | { __typename: 'OrgRemoveBillingManagerAuditEntry' }
    | { __typename: 'OrgRemoveMemberAuditEntry' }
    | { __typename: 'OrgRemoveOutsideCollaboratorAuditEntry' }
    | { __typename: 'OrgRestoreMemberAuditEntry' }
    | { __typename: 'OrgUnblockUserAuditEntry' }
    | { __typename: 'OrgUpdateDefaultRepositoryPermissionAuditEntry' }
    | { __typename: 'OrgUpdateMemberAuditEntry' }
    | { __typename: 'OrgUpdateMemberRepositoryCreationPermissionAuditEntry' }
    | { __typename: 'OrgUpdateMemberRepositoryInvitationPermissionAuditEntry' }
    | { __typename: 'Organization' }
    | { __typename: 'OrganizationIdentityProvider' }
    | { __typename: 'OrganizationInvitation' }
    | { __typename: 'OrganizationMigration' }
    | { __typename: 'Package' }
    | { __typename: 'PackageFile' }
    | { __typename: 'PackageTag' }
    | { __typename: 'PackageVersion' }
    | { __typename: 'ParentIssueAddedEvent' }
    | { __typename: 'ParentIssueRemovedEvent' }
    | { __typename: 'PendingAssigneeSuggestion' }
    | { __typename: 'PendingCloseSuggestion' }
    | { __typename: 'PendingFieldSuggestion' }
    | { __typename: 'PendingLabelSuggestion' }
    | { __typename: 'PendingTypeSuggestion' }
    | { __typename: 'PinnedDiscussion' }
    | { __typename: 'PinnedEnvironment' }
    | { __typename: 'PinnedEvent' }
    | { __typename: 'PinnedIssue' }
    | { __typename: 'PinnedIssueComment' }
    | { __typename: 'PrivateRepositoryForkingDisableAuditEntry' }
    | { __typename: 'PrivateRepositoryForkingEnableAuditEntry' }
    | { __typename: 'Project' }
    | { __typename: 'ProjectCard' }
    | { __typename: 'ProjectColumn' }
    | { __typename: 'ProjectV2' }
    | { __typename: 'ProjectV2Field' }
    | { __typename: 'ProjectV2Item' }
    | { __typename: 'ProjectV2ItemFieldDateValue' }
    | { __typename: 'ProjectV2ItemFieldIterationValue' }
    | { __typename: 'ProjectV2ItemFieldMultiSelectValue' }
    | { __typename: 'ProjectV2ItemFieldNumberValue' }
    | { __typename: 'ProjectV2ItemFieldSingleSelectValue' }
    | { __typename: 'ProjectV2ItemFieldTextValue' }
    | { __typename: 'ProjectV2ItemStatusChangedEvent' }
    | { __typename: 'ProjectV2IterationField' }
    | { __typename: 'ProjectV2MultiSelectField' }
    | { __typename: 'ProjectV2SingleSelectField' }
    | { __typename: 'ProjectV2StatusUpdate' }
    | { __typename: 'ProjectV2View' }
    | { __typename: 'ProjectV2Workflow' }
    | { __typename: 'PublicKey' }
    | { __typename: 'PullRequest' }
    | { __typename: 'PullRequestCommit' }
    | { __typename: 'PullRequestCommitCommentThread' }
    | { __typename: 'PullRequestReview' }
    | { __typename: 'PullRequestReviewComment' }
    | { __typename: 'PullRequestReviewThread', isResolved: boolean, comments: { totalCount: number } }
    | { __typename: 'PullRequestStack' }
    | { __typename: 'PullRequestStackEntry' }
    | { __typename: 'PullRequestThread' }
    | { __typename: 'Push' }
    | { __typename: 'PushAllowance' }
    | { __typename: 'Query' }
    | { __typename: 'Reaction' }
    | { __typename: 'ReadyForReviewEvent' }
    | { __typename: 'Ref' }
    | { __typename: 'ReferencedEvent' }
    | { __typename: 'Release' }
    | { __typename: 'ReleaseAsset' }
    | { __typename: 'RemovedFromMergeQueueEvent' }
    | { __typename: 'RemovedFromProjectEvent' }
    | { __typename: 'RemovedFromProjectV2Event' }
    | { __typename: 'RemovedFromStackEvent' }
    | { __typename: 'RenamedTitleEvent' }
    | { __typename: 'ReopenedEvent' }
    | { __typename: 'RepoAccessAuditEntry' }
    | { __typename: 'RepoAddMemberAuditEntry' }
    | { __typename: 'RepoAddTopicAuditEntry' }
    | { __typename: 'RepoArchivedAuditEntry' }
    | { __typename: 'RepoChangeMergeSettingAuditEntry' }
    | { __typename: 'RepoConfigDisableAnonymousGitAccessAuditEntry' }
    | { __typename: 'RepoConfigDisableCollaboratorsOnlyAuditEntry' }
    | { __typename: 'RepoConfigDisableContributorsOnlyAuditEntry' }
    | { __typename: 'RepoConfigDisableSockpuppetDisallowedAuditEntry' }
    | { __typename: 'RepoConfigEnableAnonymousGitAccessAuditEntry' }
    | { __typename: 'RepoConfigEnableCollaboratorsOnlyAuditEntry' }
    | { __typename: 'RepoConfigEnableContributorsOnlyAuditEntry' }
    | { __typename: 'RepoConfigEnableSockpuppetDisallowedAuditEntry' }
    | { __typename: 'RepoConfigLockAnonymousGitAccessAuditEntry' }
    | { __typename: 'RepoConfigUnlockAnonymousGitAccessAuditEntry' }
    | { __typename: 'RepoCreateAuditEntry' }
    | { __typename: 'RepoDestroyAuditEntry' }
    | { __typename: 'RepoRemoveMemberAuditEntry' }
    | { __typename: 'RepoRemoveTopicAuditEntry' }
    | { __typename: 'Repository' }
    | { __typename: 'RepositoryCustomProperty' }
    | { __typename: 'RepositoryInvitation' }
    | { __typename: 'RepositoryMigration' }
    | { __typename: 'RepositoryRule' }
    | { __typename: 'RepositoryRuleset' }
    | { __typename: 'RepositoryRulesetBypassActor' }
    | { __typename: 'RepositoryTopic' }
    | { __typename: 'RepositoryVisibilityChangeDisableAuditEntry' }
    | { __typename: 'RepositoryVisibilityChangeEnableAuditEntry' }
    | { __typename: 'RepositoryVulnerabilityAlert' }
    | { __typename: 'ReviewDismissalAllowance' }
    | { __typename: 'ReviewDismissedEvent' }
    | { __typename: 'ReviewRequest' }
    | { __typename: 'ReviewRequestRemovedEvent' }
    | { __typename: 'ReviewRequestedEvent' }
    | { __typename: 'SavedReply' }
    | { __typename: 'SecurityAdvisory' }
    | { __typename: 'SponsorsActivity' }
    | { __typename: 'SponsorsListing' }
    | { __typename: 'SponsorsListingFeaturedItem' }
    | { __typename: 'SponsorsTier' }
    | { __typename: 'Sponsorship' }
    | { __typename: 'SponsorshipNewsletter' }
    | { __typename: 'Status' }
    | { __typename: 'StatusCheckRollup' }
    | { __typename: 'StatusContext' }
    | { __typename: 'SubIssueAddedEvent' }
    | { __typename: 'SubIssueRemovedEvent' }
    | { __typename: 'SubscribedEvent' }
    | { __typename: 'Tag' }
    | { __typename: 'Team' }
    | { __typename: 'TeamAddMemberAuditEntry' }
    | { __typename: 'TeamAddRepositoryAuditEntry' }
    | { __typename: 'TeamChangeParentTeamAuditEntry' }
    | { __typename: 'TeamRemoveMemberAuditEntry' }
    | { __typename: 'TeamRemoveRepositoryAuditEntry' }
    | { __typename: 'Topic' }
    | { __typename: 'TransferredEvent' }
    | { __typename: 'Tree' }
    | { __typename: 'UnassignedEvent' }
    | { __typename: 'UnlabeledEvent' }
    | { __typename: 'UnlockedEvent' }
    | { __typename: 'UnmarkedAsDuplicateEvent' }
    | { __typename: 'UnpinnedEvent' }
    | { __typename: 'UnsubscribedEvent' }
    | { __typename: 'User' }
    | { __typename: 'UserBlockedEvent' }
    | { __typename: 'UserContentEdit' }
    | { __typename: 'UserList' }
    | { __typename: 'UserNamespaceRepository' }
    | { __typename: 'UserStatus' }
    | { __typename: 'VerifiableDomain' }
    | { __typename: 'Workflow' }
    | { __typename: 'WorkflowRun' }
    | { __typename: 'WorkflowRunFile' }
   | null };

export type ReviewStateQueryVariables = Exact<{
  id: string;
}>;


export type ReviewStateQuery = { node:
    | { __typename: 'AddedToMergeQueueEvent' }
    | { __typename: 'AddedToProjectEvent' }
    | { __typename: 'AddedToProjectV2Event' }
    | { __typename: 'AddedToStackEvent' }
    | { __typename: 'App' }
    | { __typename: 'AssignedEvent' }
    | { __typename: 'AutoMergeDisabledEvent' }
    | { __typename: 'AutoMergeEnabledEvent' }
    | { __typename: 'AutoRebaseEnabledEvent' }
    | { __typename: 'AutoSquashEnabledEvent' }
    | { __typename: 'AutomaticBaseChangeFailedEvent' }
    | { __typename: 'AutomaticBaseChangeSucceededEvent' }
    | { __typename: 'BaseRefChangedEvent' }
    | { __typename: 'BaseRefDeletedEvent' }
    | { __typename: 'BaseRefForcePushedEvent' }
    | { __typename: 'Blob' }
    | { __typename: 'BlockedByAddedEvent' }
    | { __typename: 'BlockedByRemovedEvent' }
    | { __typename: 'BlockingAddedEvent' }
    | { __typename: 'BlockingRemovedEvent' }
    | { __typename: 'Bot' }
    | { __typename: 'BranchProtectionRule' }
    | { __typename: 'BypassForcePushAllowance' }
    | { __typename: 'BypassPullRequestAllowance' }
    | { __typename: 'CWE' }
    | { __typename: 'CheckRun' }
    | { __typename: 'CheckSuite' }
    | { __typename: 'ClosedEvent' }
    | { __typename: 'CodeOfConduct' }
    | { __typename: 'CommentDeletedEvent' }
    | { __typename: 'Commit' }
    | { __typename: 'CommitComment' }
    | { __typename: 'CommitCommentThread' }
    | { __typename: 'Comparison' }
    | { __typename: 'ConnectedEvent' }
    | { __typename: 'ConvertToDraftEvent' }
    | { __typename: 'ConvertedFromDraftEvent' }
    | { __typename: 'ConvertedNoteToIssueEvent' }
    | { __typename: 'ConvertedToDiscussionEvent' }
    | { __typename: 'CrossReferencedEvent' }
    | { __typename: 'DemilestonedEvent' }
    | { __typename: 'DependencyGraphManifest' }
    | { __typename: 'DeployKey' }
    | { __typename: 'DeployedEvent' }
    | { __typename: 'Deployment' }
    | { __typename: 'DeploymentEnvironmentChangedEvent' }
    | { __typename: 'DeploymentReview' }
    | { __typename: 'DeploymentStatus' }
    | { __typename: 'DisconnectedEvent' }
    | { __typename: 'Discussion' }
    | { __typename: 'DiscussionCategory' }
    | { __typename: 'DiscussionComment' }
    | { __typename: 'DiscussionPoll' }
    | { __typename: 'DiscussionPollOption' }
    | { __typename: 'DraftIssue' }
    | { __typename: 'Enterprise' }
    | { __typename: 'EnterpriseAdministratorInvitation' }
    | { __typename: 'EnterpriseIdentityProvider' }
    | { __typename: 'EnterpriseMemberInvitation' }
    | { __typename: 'EnterpriseRepositoryInfo' }
    | { __typename: 'EnterpriseServerInstallation' }
    | { __typename: 'EnterpriseServerUserAccount' }
    | { __typename: 'EnterpriseServerUserAccountEmail' }
    | { __typename: 'EnterpriseServerUserAccountsUpload' }
    | { __typename: 'EnterpriseTeam' }
    | { __typename: 'EnterpriseUserAccount' }
    | { __typename: 'Environment' }
    | { __typename: 'ExternalIdentity' }
    | { __typename: 'Gist' }
    | { __typename: 'GistComment' }
    | { __typename: 'HeadRefDeletedEvent' }
    | { __typename: 'HeadRefForcePushedEvent' }
    | { __typename: 'HeadRefRestoredEvent' }
    | { __typename: 'IpAllowListEntry' }
    | { __typename: 'Issue' }
    | { __typename: 'IssueComment' }
    | { __typename: 'IssueCommentPinnedEvent' }
    | { __typename: 'IssueCommentUnpinnedEvent' }
    | { __typename: 'IssueFieldAddedEvent' }
    | { __typename: 'IssueFieldChangedEvent' }
    | { __typename: 'IssueFieldDate' }
    | { __typename: 'IssueFieldDateValue' }
    | { __typename: 'IssueFieldMultiSelect' }
    | { __typename: 'IssueFieldMultiSelectValue' }
    | { __typename: 'IssueFieldNumber' }
    | { __typename: 'IssueFieldNumberValue' }
    | { __typename: 'IssueFieldRemovedEvent' }
    | { __typename: 'IssueFieldSingleSelect' }
    | { __typename: 'IssueFieldSingleSelectOption' }
    | { __typename: 'IssueFieldSingleSelectValue' }
    | { __typename: 'IssueFieldText' }
    | { __typename: 'IssueFieldTextValue' }
    | { __typename: 'IssueType' }
    | { __typename: 'IssueTypeAddedEvent' }
    | { __typename: 'IssueTypeChangedEvent' }
    | { __typename: 'IssueTypeRemovedEvent' }
    | { __typename: 'Label' }
    | { __typename: 'LabeledEvent' }
    | { __typename: 'Language' }
    | { __typename: 'License' }
    | { __typename: 'LinkedBranch' }
    | { __typename: 'LockedEvent' }
    | { __typename: 'Mannequin' }
    | { __typename: 'MarkedAsDuplicateEvent' }
    | { __typename: 'MarketplaceCategory' }
    | { __typename: 'MarketplaceListing' }
    | { __typename: 'MemberFeatureRequestNotification' }
    | { __typename: 'MembersCanDeleteReposClearAuditEntry' }
    | { __typename: 'MembersCanDeleteReposDisableAuditEntry' }
    | { __typename: 'MembersCanDeleteReposEnableAuditEntry' }
    | { __typename: 'MentionedEvent' }
    | { __typename: 'MergeQueue' }
    | { __typename: 'MergeQueueEntry' }
    | { __typename: 'MergedEvent' }
    | { __typename: 'MigrationSource' }
    | { __typename: 'Milestone' }
    | { __typename: 'MilestonedEvent' }
    | { __typename: 'MovedColumnsInProjectEvent' }
    | { __typename: 'OIDCProvider' }
    | { __typename: 'OauthApplicationCreateAuditEntry' }
    | { __typename: 'OrgAddBillingManagerAuditEntry' }
    | { __typename: 'OrgAddMemberAuditEntry' }
    | { __typename: 'OrgBlockUserAuditEntry' }
    | { __typename: 'OrgConfigDisableCollaboratorsOnlyAuditEntry' }
    | { __typename: 'OrgConfigEnableCollaboratorsOnlyAuditEntry' }
    | { __typename: 'OrgCreateAuditEntry' }
    | { __typename: 'OrgDisableOauthAppRestrictionsAuditEntry' }
    | { __typename: 'OrgDisableSamlAuditEntry' }
    | { __typename: 'OrgDisableTwoFactorRequirementAuditEntry' }
    | { __typename: 'OrgEnableOauthAppRestrictionsAuditEntry' }
    | { __typename: 'OrgEnableSamlAuditEntry' }
    | { __typename: 'OrgEnableTwoFactorRequirementAuditEntry' }
    | { __typename: 'OrgInviteMemberAuditEntry' }
    | { __typename: 'OrgInviteToBusinessAuditEntry' }
    | { __typename: 'OrgOauthAppAccessApprovedAuditEntry' }
    | { __typename: 'OrgOauthAppAccessBlockedAuditEntry' }
    | { __typename: 'OrgOauthAppAccessDeniedAuditEntry' }
    | { __typename: 'OrgOauthAppAccessRequestedAuditEntry' }
    | { __typename: 'OrgOauthAppAccessUnblockedAuditEntry' }
    | { __typename: 'OrgRemoveBillingManagerAuditEntry' }
    | { __typename: 'OrgRemoveMemberAuditEntry' }
    | { __typename: 'OrgRemoveOutsideCollaboratorAuditEntry' }
    | { __typename: 'OrgRestoreMemberAuditEntry' }
    | { __typename: 'OrgUnblockUserAuditEntry' }
    | { __typename: 'OrgUpdateDefaultRepositoryPermissionAuditEntry' }
    | { __typename: 'OrgUpdateMemberAuditEntry' }
    | { __typename: 'OrgUpdateMemberRepositoryCreationPermissionAuditEntry' }
    | { __typename: 'OrgUpdateMemberRepositoryInvitationPermissionAuditEntry' }
    | { __typename: 'Organization' }
    | { __typename: 'OrganizationIdentityProvider' }
    | { __typename: 'OrganizationInvitation' }
    | { __typename: 'OrganizationMigration' }
    | { __typename: 'Package' }
    | { __typename: 'PackageFile' }
    | { __typename: 'PackageTag' }
    | { __typename: 'PackageVersion' }
    | { __typename: 'ParentIssueAddedEvent' }
    | { __typename: 'ParentIssueRemovedEvent' }
    | { __typename: 'PendingAssigneeSuggestion' }
    | { __typename: 'PendingCloseSuggestion' }
    | { __typename: 'PendingFieldSuggestion' }
    | { __typename: 'PendingLabelSuggestion' }
    | { __typename: 'PendingTypeSuggestion' }
    | { __typename: 'PinnedDiscussion' }
    | { __typename: 'PinnedEnvironment' }
    | { __typename: 'PinnedEvent' }
    | { __typename: 'PinnedIssue' }
    | { __typename: 'PinnedIssueComment' }
    | { __typename: 'PrivateRepositoryForkingDisableAuditEntry' }
    | { __typename: 'PrivateRepositoryForkingEnableAuditEntry' }
    | { __typename: 'Project' }
    | { __typename: 'ProjectCard' }
    | { __typename: 'ProjectColumn' }
    | { __typename: 'ProjectV2' }
    | { __typename: 'ProjectV2Field' }
    | { __typename: 'ProjectV2Item' }
    | { __typename: 'ProjectV2ItemFieldDateValue' }
    | { __typename: 'ProjectV2ItemFieldIterationValue' }
    | { __typename: 'ProjectV2ItemFieldMultiSelectValue' }
    | { __typename: 'ProjectV2ItemFieldNumberValue' }
    | { __typename: 'ProjectV2ItemFieldSingleSelectValue' }
    | { __typename: 'ProjectV2ItemFieldTextValue' }
    | { __typename: 'ProjectV2ItemStatusChangedEvent' }
    | { __typename: 'ProjectV2IterationField' }
    | { __typename: 'ProjectV2MultiSelectField' }
    | { __typename: 'ProjectV2SingleSelectField' }
    | { __typename: 'ProjectV2StatusUpdate' }
    | { __typename: 'ProjectV2View' }
    | { __typename: 'ProjectV2Workflow' }
    | { __typename: 'PublicKey' }
    | { __typename: 'PullRequest' }
    | { __typename: 'PullRequestCommit' }
    | { __typename: 'PullRequestCommitCommentThread' }
    | { __typename: 'PullRequestReview', state: PullRequestReviewState }
    | { __typename: 'PullRequestReviewComment' }
    | { __typename: 'PullRequestReviewThread' }
    | { __typename: 'PullRequestStack' }
    | { __typename: 'PullRequestStackEntry' }
    | { __typename: 'PullRequestThread' }
    | { __typename: 'Push' }
    | { __typename: 'PushAllowance' }
    | { __typename: 'Query' }
    | { __typename: 'Reaction' }
    | { __typename: 'ReadyForReviewEvent' }
    | { __typename: 'Ref' }
    | { __typename: 'ReferencedEvent' }
    | { __typename: 'Release' }
    | { __typename: 'ReleaseAsset' }
    | { __typename: 'RemovedFromMergeQueueEvent' }
    | { __typename: 'RemovedFromProjectEvent' }
    | { __typename: 'RemovedFromProjectV2Event' }
    | { __typename: 'RemovedFromStackEvent' }
    | { __typename: 'RenamedTitleEvent' }
    | { __typename: 'ReopenedEvent' }
    | { __typename: 'RepoAccessAuditEntry' }
    | { __typename: 'RepoAddMemberAuditEntry' }
    | { __typename: 'RepoAddTopicAuditEntry' }
    | { __typename: 'RepoArchivedAuditEntry' }
    | { __typename: 'RepoChangeMergeSettingAuditEntry' }
    | { __typename: 'RepoConfigDisableAnonymousGitAccessAuditEntry' }
    | { __typename: 'RepoConfigDisableCollaboratorsOnlyAuditEntry' }
    | { __typename: 'RepoConfigDisableContributorsOnlyAuditEntry' }
    | { __typename: 'RepoConfigDisableSockpuppetDisallowedAuditEntry' }
    | { __typename: 'RepoConfigEnableAnonymousGitAccessAuditEntry' }
    | { __typename: 'RepoConfigEnableCollaboratorsOnlyAuditEntry' }
    | { __typename: 'RepoConfigEnableContributorsOnlyAuditEntry' }
    | { __typename: 'RepoConfigEnableSockpuppetDisallowedAuditEntry' }
    | { __typename: 'RepoConfigLockAnonymousGitAccessAuditEntry' }
    | { __typename: 'RepoConfigUnlockAnonymousGitAccessAuditEntry' }
    | { __typename: 'RepoCreateAuditEntry' }
    | { __typename: 'RepoDestroyAuditEntry' }
    | { __typename: 'RepoRemoveMemberAuditEntry' }
    | { __typename: 'RepoRemoveTopicAuditEntry' }
    | { __typename: 'Repository' }
    | { __typename: 'RepositoryCustomProperty' }
    | { __typename: 'RepositoryInvitation' }
    | { __typename: 'RepositoryMigration' }
    | { __typename: 'RepositoryRule' }
    | { __typename: 'RepositoryRuleset' }
    | { __typename: 'RepositoryRulesetBypassActor' }
    | { __typename: 'RepositoryTopic' }
    | { __typename: 'RepositoryVisibilityChangeDisableAuditEntry' }
    | { __typename: 'RepositoryVisibilityChangeEnableAuditEntry' }
    | { __typename: 'RepositoryVulnerabilityAlert' }
    | { __typename: 'ReviewDismissalAllowance' }
    | { __typename: 'ReviewDismissedEvent' }
    | { __typename: 'ReviewRequest' }
    | { __typename: 'ReviewRequestRemovedEvent' }
    | { __typename: 'ReviewRequestedEvent' }
    | { __typename: 'SavedReply' }
    | { __typename: 'SecurityAdvisory' }
    | { __typename: 'SponsorsActivity' }
    | { __typename: 'SponsorsListing' }
    | { __typename: 'SponsorsListingFeaturedItem' }
    | { __typename: 'SponsorsTier' }
    | { __typename: 'Sponsorship' }
    | { __typename: 'SponsorshipNewsletter' }
    | { __typename: 'Status' }
    | { __typename: 'StatusCheckRollup' }
    | { __typename: 'StatusContext' }
    | { __typename: 'SubIssueAddedEvent' }
    | { __typename: 'SubIssueRemovedEvent' }
    | { __typename: 'SubscribedEvent' }
    | { __typename: 'Tag' }
    | { __typename: 'Team' }
    | { __typename: 'TeamAddMemberAuditEntry' }
    | { __typename: 'TeamAddRepositoryAuditEntry' }
    | { __typename: 'TeamChangeParentTeamAuditEntry' }
    | { __typename: 'TeamRemoveMemberAuditEntry' }
    | { __typename: 'TeamRemoveRepositoryAuditEntry' }
    | { __typename: 'Topic' }
    | { __typename: 'TransferredEvent' }
    | { __typename: 'Tree' }
    | { __typename: 'UnassignedEvent' }
    | { __typename: 'UnlabeledEvent' }
    | { __typename: 'UnlockedEvent' }
    | { __typename: 'UnmarkedAsDuplicateEvent' }
    | { __typename: 'UnpinnedEvent' }
    | { __typename: 'UnsubscribedEvent' }
    | { __typename: 'User' }
    | { __typename: 'UserBlockedEvent' }
    | { __typename: 'UserContentEdit' }
    | { __typename: 'UserList' }
    | { __typename: 'UserNamespaceRepository' }
    | { __typename: 'UserStatus' }
    | { __typename: 'VerifiableDomain' }
    | { __typename: 'Workflow' }
    | { __typename: 'WorkflowRun' }
    | { __typename: 'WorkflowRunFile' }
   | null };

export type ReviewThreadCommentsQueryVariables = Exact<{
  id: string;
  first: number;
  after: string | null | undefined;
}>;


export type ReviewThreadCommentsQuery = { rateLimit: { cost: number, limit: number, remaining: number, used: number, resetAt: string } | null, node:
    | { __typename: 'AddedToMergeQueueEvent' }
    | { __typename: 'AddedToProjectEvent' }
    | { __typename: 'AddedToProjectV2Event' }
    | { __typename: 'AddedToStackEvent' }
    | { __typename: 'App' }
    | { __typename: 'AssignedEvent' }
    | { __typename: 'AutoMergeDisabledEvent' }
    | { __typename: 'AutoMergeEnabledEvent' }
    | { __typename: 'AutoRebaseEnabledEvent' }
    | { __typename: 'AutoSquashEnabledEvent' }
    | { __typename: 'AutomaticBaseChangeFailedEvent' }
    | { __typename: 'AutomaticBaseChangeSucceededEvent' }
    | { __typename: 'BaseRefChangedEvent' }
    | { __typename: 'BaseRefDeletedEvent' }
    | { __typename: 'BaseRefForcePushedEvent' }
    | { __typename: 'Blob' }
    | { __typename: 'BlockedByAddedEvent' }
    | { __typename: 'BlockedByRemovedEvent' }
    | { __typename: 'BlockingAddedEvent' }
    | { __typename: 'BlockingRemovedEvent' }
    | { __typename: 'Bot' }
    | { __typename: 'BranchProtectionRule' }
    | { __typename: 'BypassForcePushAllowance' }
    | { __typename: 'BypassPullRequestAllowance' }
    | { __typename: 'CWE' }
    | { __typename: 'CheckRun' }
    | { __typename: 'CheckSuite' }
    | { __typename: 'ClosedEvent' }
    | { __typename: 'CodeOfConduct' }
    | { __typename: 'CommentDeletedEvent' }
    | { __typename: 'Commit' }
    | { __typename: 'CommitComment' }
    | { __typename: 'CommitCommentThread' }
    | { __typename: 'Comparison' }
    | { __typename: 'ConnectedEvent' }
    | { __typename: 'ConvertToDraftEvent' }
    | { __typename: 'ConvertedFromDraftEvent' }
    | { __typename: 'ConvertedNoteToIssueEvent' }
    | { __typename: 'ConvertedToDiscussionEvent' }
    | { __typename: 'CrossReferencedEvent' }
    | { __typename: 'DemilestonedEvent' }
    | { __typename: 'DependencyGraphManifest' }
    | { __typename: 'DeployKey' }
    | { __typename: 'DeployedEvent' }
    | { __typename: 'Deployment' }
    | { __typename: 'DeploymentEnvironmentChangedEvent' }
    | { __typename: 'DeploymentReview' }
    | { __typename: 'DeploymentStatus' }
    | { __typename: 'DisconnectedEvent' }
    | { __typename: 'Discussion' }
    | { __typename: 'DiscussionCategory' }
    | { __typename: 'DiscussionComment' }
    | { __typename: 'DiscussionPoll' }
    | { __typename: 'DiscussionPollOption' }
    | { __typename: 'DraftIssue' }
    | { __typename: 'Enterprise' }
    | { __typename: 'EnterpriseAdministratorInvitation' }
    | { __typename: 'EnterpriseIdentityProvider' }
    | { __typename: 'EnterpriseMemberInvitation' }
    | { __typename: 'EnterpriseRepositoryInfo' }
    | { __typename: 'EnterpriseServerInstallation' }
    | { __typename: 'EnterpriseServerUserAccount' }
    | { __typename: 'EnterpriseServerUserAccountEmail' }
    | { __typename: 'EnterpriseServerUserAccountsUpload' }
    | { __typename: 'EnterpriseTeam' }
    | { __typename: 'EnterpriseUserAccount' }
    | { __typename: 'Environment' }
    | { __typename: 'ExternalIdentity' }
    | { __typename: 'Gist' }
    | { __typename: 'GistComment' }
    | { __typename: 'HeadRefDeletedEvent' }
    | { __typename: 'HeadRefForcePushedEvent' }
    | { __typename: 'HeadRefRestoredEvent' }
    | { __typename: 'IpAllowListEntry' }
    | { __typename: 'Issue' }
    | { __typename: 'IssueComment' }
    | { __typename: 'IssueCommentPinnedEvent' }
    | { __typename: 'IssueCommentUnpinnedEvent' }
    | { __typename: 'IssueFieldAddedEvent' }
    | { __typename: 'IssueFieldChangedEvent' }
    | { __typename: 'IssueFieldDate' }
    | { __typename: 'IssueFieldDateValue' }
    | { __typename: 'IssueFieldMultiSelect' }
    | { __typename: 'IssueFieldMultiSelectValue' }
    | { __typename: 'IssueFieldNumber' }
    | { __typename: 'IssueFieldNumberValue' }
    | { __typename: 'IssueFieldRemovedEvent' }
    | { __typename: 'IssueFieldSingleSelect' }
    | { __typename: 'IssueFieldSingleSelectOption' }
    | { __typename: 'IssueFieldSingleSelectValue' }
    | { __typename: 'IssueFieldText' }
    | { __typename: 'IssueFieldTextValue' }
    | { __typename: 'IssueType' }
    | { __typename: 'IssueTypeAddedEvent' }
    | { __typename: 'IssueTypeChangedEvent' }
    | { __typename: 'IssueTypeRemovedEvent' }
    | { __typename: 'Label' }
    | { __typename: 'LabeledEvent' }
    | { __typename: 'Language' }
    | { __typename: 'License' }
    | { __typename: 'LinkedBranch' }
    | { __typename: 'LockedEvent' }
    | { __typename: 'Mannequin' }
    | { __typename: 'MarkedAsDuplicateEvent' }
    | { __typename: 'MarketplaceCategory' }
    | { __typename: 'MarketplaceListing' }
    | { __typename: 'MemberFeatureRequestNotification' }
    | { __typename: 'MembersCanDeleteReposClearAuditEntry' }
    | { __typename: 'MembersCanDeleteReposDisableAuditEntry' }
    | { __typename: 'MembersCanDeleteReposEnableAuditEntry' }
    | { __typename: 'MentionedEvent' }
    | { __typename: 'MergeQueue' }
    | { __typename: 'MergeQueueEntry' }
    | { __typename: 'MergedEvent' }
    | { __typename: 'MigrationSource' }
    | { __typename: 'Milestone' }
    | { __typename: 'MilestonedEvent' }
    | { __typename: 'MovedColumnsInProjectEvent' }
    | { __typename: 'OIDCProvider' }
    | { __typename: 'OauthApplicationCreateAuditEntry' }
    | { __typename: 'OrgAddBillingManagerAuditEntry' }
    | { __typename: 'OrgAddMemberAuditEntry' }
    | { __typename: 'OrgBlockUserAuditEntry' }
    | { __typename: 'OrgConfigDisableCollaboratorsOnlyAuditEntry' }
    | { __typename: 'OrgConfigEnableCollaboratorsOnlyAuditEntry' }
    | { __typename: 'OrgCreateAuditEntry' }
    | { __typename: 'OrgDisableOauthAppRestrictionsAuditEntry' }
    | { __typename: 'OrgDisableSamlAuditEntry' }
    | { __typename: 'OrgDisableTwoFactorRequirementAuditEntry' }
    | { __typename: 'OrgEnableOauthAppRestrictionsAuditEntry' }
    | { __typename: 'OrgEnableSamlAuditEntry' }
    | { __typename: 'OrgEnableTwoFactorRequirementAuditEntry' }
    | { __typename: 'OrgInviteMemberAuditEntry' }
    | { __typename: 'OrgInviteToBusinessAuditEntry' }
    | { __typename: 'OrgOauthAppAccessApprovedAuditEntry' }
    | { __typename: 'OrgOauthAppAccessBlockedAuditEntry' }
    | { __typename: 'OrgOauthAppAccessDeniedAuditEntry' }
    | { __typename: 'OrgOauthAppAccessRequestedAuditEntry' }
    | { __typename: 'OrgOauthAppAccessUnblockedAuditEntry' }
    | { __typename: 'OrgRemoveBillingManagerAuditEntry' }
    | { __typename: 'OrgRemoveMemberAuditEntry' }
    | { __typename: 'OrgRemoveOutsideCollaboratorAuditEntry' }
    | { __typename: 'OrgRestoreMemberAuditEntry' }
    | { __typename: 'OrgUnblockUserAuditEntry' }
    | { __typename: 'OrgUpdateDefaultRepositoryPermissionAuditEntry' }
    | { __typename: 'OrgUpdateMemberAuditEntry' }
    | { __typename: 'OrgUpdateMemberRepositoryCreationPermissionAuditEntry' }
    | { __typename: 'OrgUpdateMemberRepositoryInvitationPermissionAuditEntry' }
    | { __typename: 'Organization' }
    | { __typename: 'OrganizationIdentityProvider' }
    | { __typename: 'OrganizationInvitation' }
    | { __typename: 'OrganizationMigration' }
    | { __typename: 'Package' }
    | { __typename: 'PackageFile' }
    | { __typename: 'PackageTag' }
    | { __typename: 'PackageVersion' }
    | { __typename: 'ParentIssueAddedEvent' }
    | { __typename: 'ParentIssueRemovedEvent' }
    | { __typename: 'PendingAssigneeSuggestion' }
    | { __typename: 'PendingCloseSuggestion' }
    | { __typename: 'PendingFieldSuggestion' }
    | { __typename: 'PendingLabelSuggestion' }
    | { __typename: 'PendingTypeSuggestion' }
    | { __typename: 'PinnedDiscussion' }
    | { __typename: 'PinnedEnvironment' }
    | { __typename: 'PinnedEvent' }
    | { __typename: 'PinnedIssue' }
    | { __typename: 'PinnedIssueComment' }
    | { __typename: 'PrivateRepositoryForkingDisableAuditEntry' }
    | { __typename: 'PrivateRepositoryForkingEnableAuditEntry' }
    | { __typename: 'Project' }
    | { __typename: 'ProjectCard' }
    | { __typename: 'ProjectColumn' }
    | { __typename: 'ProjectV2' }
    | { __typename: 'ProjectV2Field' }
    | { __typename: 'ProjectV2Item' }
    | { __typename: 'ProjectV2ItemFieldDateValue' }
    | { __typename: 'ProjectV2ItemFieldIterationValue' }
    | { __typename: 'ProjectV2ItemFieldMultiSelectValue' }
    | { __typename: 'ProjectV2ItemFieldNumberValue' }
    | { __typename: 'ProjectV2ItemFieldSingleSelectValue' }
    | { __typename: 'ProjectV2ItemFieldTextValue' }
    | { __typename: 'ProjectV2ItemStatusChangedEvent' }
    | { __typename: 'ProjectV2IterationField' }
    | { __typename: 'ProjectV2MultiSelectField' }
    | { __typename: 'ProjectV2SingleSelectField' }
    | { __typename: 'ProjectV2StatusUpdate' }
    | { __typename: 'ProjectV2View' }
    | { __typename: 'ProjectV2Workflow' }
    | { __typename: 'PublicKey' }
    | { __typename: 'PullRequest' }
    | { __typename: 'PullRequestCommit' }
    | { __typename: 'PullRequestCommitCommentThread' }
    | { __typename: 'PullRequestReview' }
    | { __typename: 'PullRequestReviewComment' }
    | { __typename: 'PullRequestReviewThread', comments: { totalCount: number, pageInfo: { hasNextPage: boolean, endCursor: string | null }, nodes: Array<{ id: string, body: string, state: PullRequestReviewCommentState, createdAt: string, url: string, isMinimized: boolean, minimizedReason: string | null, viewerCanUpdate: boolean, viewerCanDelete: boolean, author:
            | { __typename: 'Bot', login: string }
            | { __typename: 'EnterpriseUserAccount', login: string }
            | { __typename: 'Mannequin', login: string }
            | { __typename: 'Organization', login: string }
            | { __typename: 'User', login: string }
           | null, commit: { oid: string } | null, originalCommit: { oid: string } | null, pullRequestReview: { id: string } | null } | null> | null } }
    | { __typename: 'PullRequestStack' }
    | { __typename: 'PullRequestStackEntry' }
    | { __typename: 'PullRequestThread' }
    | { __typename: 'Push' }
    | { __typename: 'PushAllowance' }
    | { __typename: 'Query' }
    | { __typename: 'Reaction' }
    | { __typename: 'ReadyForReviewEvent' }
    | { __typename: 'Ref' }
    | { __typename: 'ReferencedEvent' }
    | { __typename: 'Release' }
    | { __typename: 'ReleaseAsset' }
    | { __typename: 'RemovedFromMergeQueueEvent' }
    | { __typename: 'RemovedFromProjectEvent' }
    | { __typename: 'RemovedFromProjectV2Event' }
    | { __typename: 'RemovedFromStackEvent' }
    | { __typename: 'RenamedTitleEvent' }
    | { __typename: 'ReopenedEvent' }
    | { __typename: 'RepoAccessAuditEntry' }
    | { __typename: 'RepoAddMemberAuditEntry' }
    | { __typename: 'RepoAddTopicAuditEntry' }
    | { __typename: 'RepoArchivedAuditEntry' }
    | { __typename: 'RepoChangeMergeSettingAuditEntry' }
    | { __typename: 'RepoConfigDisableAnonymousGitAccessAuditEntry' }
    | { __typename: 'RepoConfigDisableCollaboratorsOnlyAuditEntry' }
    | { __typename: 'RepoConfigDisableContributorsOnlyAuditEntry' }
    | { __typename: 'RepoConfigDisableSockpuppetDisallowedAuditEntry' }
    | { __typename: 'RepoConfigEnableAnonymousGitAccessAuditEntry' }
    | { __typename: 'RepoConfigEnableCollaboratorsOnlyAuditEntry' }
    | { __typename: 'RepoConfigEnableContributorsOnlyAuditEntry' }
    | { __typename: 'RepoConfigEnableSockpuppetDisallowedAuditEntry' }
    | { __typename: 'RepoConfigLockAnonymousGitAccessAuditEntry' }
    | { __typename: 'RepoConfigUnlockAnonymousGitAccessAuditEntry' }
    | { __typename: 'RepoCreateAuditEntry' }
    | { __typename: 'RepoDestroyAuditEntry' }
    | { __typename: 'RepoRemoveMemberAuditEntry' }
    | { __typename: 'RepoRemoveTopicAuditEntry' }
    | { __typename: 'Repository' }
    | { __typename: 'RepositoryCustomProperty' }
    | { __typename: 'RepositoryInvitation' }
    | { __typename: 'RepositoryMigration' }
    | { __typename: 'RepositoryRule' }
    | { __typename: 'RepositoryRuleset' }
    | { __typename: 'RepositoryRulesetBypassActor' }
    | { __typename: 'RepositoryTopic' }
    | { __typename: 'RepositoryVisibilityChangeDisableAuditEntry' }
    | { __typename: 'RepositoryVisibilityChangeEnableAuditEntry' }
    | { __typename: 'RepositoryVulnerabilityAlert' }
    | { __typename: 'ReviewDismissalAllowance' }
    | { __typename: 'ReviewDismissedEvent' }
    | { __typename: 'ReviewRequest' }
    | { __typename: 'ReviewRequestRemovedEvent' }
    | { __typename: 'ReviewRequestedEvent' }
    | { __typename: 'SavedReply' }
    | { __typename: 'SecurityAdvisory' }
    | { __typename: 'SponsorsActivity' }
    | { __typename: 'SponsorsListing' }
    | { __typename: 'SponsorsListingFeaturedItem' }
    | { __typename: 'SponsorsTier' }
    | { __typename: 'Sponsorship' }
    | { __typename: 'SponsorshipNewsletter' }
    | { __typename: 'Status' }
    | { __typename: 'StatusCheckRollup' }
    | { __typename: 'StatusContext' }
    | { __typename: 'SubIssueAddedEvent' }
    | { __typename: 'SubIssueRemovedEvent' }
    | { __typename: 'SubscribedEvent' }
    | { __typename: 'Tag' }
    | { __typename: 'Team' }
    | { __typename: 'TeamAddMemberAuditEntry' }
    | { __typename: 'TeamAddRepositoryAuditEntry' }
    | { __typename: 'TeamChangeParentTeamAuditEntry' }
    | { __typename: 'TeamRemoveMemberAuditEntry' }
    | { __typename: 'TeamRemoveRepositoryAuditEntry' }
    | { __typename: 'Topic' }
    | { __typename: 'TransferredEvent' }
    | { __typename: 'Tree' }
    | { __typename: 'UnassignedEvent' }
    | { __typename: 'UnlabeledEvent' }
    | { __typename: 'UnlockedEvent' }
    | { __typename: 'UnmarkedAsDuplicateEvent' }
    | { __typename: 'UnpinnedEvent' }
    | { __typename: 'UnsubscribedEvent' }
    | { __typename: 'User' }
    | { __typename: 'UserBlockedEvent' }
    | { __typename: 'UserContentEdit' }
    | { __typename: 'UserList' }
    | { __typename: 'UserNamespaceRepository' }
    | { __typename: 'UserStatus' }
    | { __typename: 'VerifiableDomain' }
    | { __typename: 'Workflow' }
    | { __typename: 'WorkflowRun' }
    | { __typename: 'WorkflowRunFile' }
   | null };

export type ReviewCommentFragment = { id: string, body: string, state: PullRequestReviewCommentState, createdAt: string, url: string, isMinimized: boolean, minimizedReason: string | null, viewerCanUpdate: boolean, viewerCanDelete: boolean, author:
    | { __typename: 'Bot', login: string }
    | { __typename: 'EnterpriseUserAccount', login: string }
    | { __typename: 'Mannequin', login: string }
    | { __typename: 'Organization', login: string }
    | { __typename: 'User', login: string }
   | null, commit: { oid: string } | null, originalCommit: { oid: string } | null, pullRequestReview: { id: string } | null };

export type ReviewThreadCursorsQueryVariables = Exact<{
  owner: string;
  name: string;
  number: number;
  after: string | null | undefined;
}>;


export type ReviewThreadCursorsQuery = { rateLimit: { cost: number, limit: number, remaining: number, used: number, resetAt: string } | null, repository: { pullRequest: { reviewThreads: { totalCount: number, pageInfo: { hasNextPage: boolean, endCursor: string | null }, edges: Array<{ cursor: string } | null> | null } } | null } | null };

export type ReviewThreadsQueryVariables = Exact<{
  owner: string;
  name: string;
  number: number;
  first: number;
  after: string | null | undefined;
}>;


export type ReviewThreadsQuery = { rateLimit: { cost: number, limit: number, remaining: number, used: number, resetAt: string } | null, repository: { pullRequest: { reviewThreads: { totalCount: number, pageInfo: { hasNextPage: boolean, endCursor: string | null }, nodes: Array<{ id: string, path: string, subjectType: PullRequestReviewThreadSubjectType, diffSide: DiffSide, startDiffSide: DiffSide | null, line: number | null, startLine: number | null, originalLine: number | null, originalStartLine: number | null, isOutdated: boolean, isResolved: boolean, viewerCanReply: boolean, viewerCanResolve: boolean, viewerCanUnresolve: boolean, comments: { totalCount: number, pageInfo: { hasNextPage: boolean, endCursor: string | null }, nodes: Array<{ id: string, body: string, state: PullRequestReviewCommentState, createdAt: string, url: string, isMinimized: boolean, minimizedReason: string | null, viewerCanUpdate: boolean, viewerCanDelete: boolean, author:
                | { __typename: 'Bot', login: string }
                | { __typename: 'EnterpriseUserAccount', login: string }
                | { __typename: 'Mannequin', login: string }
                | { __typename: 'Organization', login: string }
                | { __typename: 'User', login: string }
               | null, commit: { oid: string } | null, originalCommit: { oid: string } | null, pullRequestReview: { id: string } | null } | null> | null } } | null> | null } } | null } | null };

export type ThreadFieldsFragment = { id: string, path: string, subjectType: PullRequestReviewThreadSubjectType, diffSide: DiffSide, startDiffSide: DiffSide | null, line: number | null, startLine: number | null, originalLine: number | null, originalStartLine: number | null, isOutdated: boolean, isResolved: boolean, viewerCanReply: boolean, viewerCanResolve: boolean, viewerCanUnresolve: boolean };

export type CommentItemFragment = { id: string, body: string, createdAt: string, lastEditedAt: string | null, url: string, isMinimized: boolean, minimizedReason: string | null, viewerCanUpdate: boolean, viewerCanDelete: boolean, author:
    | { __typename: 'Bot', login: string }
    | { __typename: 'EnterpriseUserAccount', login: string }
    | { __typename: 'Mannequin', login: string }
    | { __typename: 'Organization', login: string }
    | { __typename: 'User', login: string }
   | null };

export type ReviewItemFragment = { id: string, body: string, state: PullRequestReviewState, createdAt: string, submittedAt: string | null, lastEditedAt: string | null, url: string, isMinimized: boolean, author:
    | { __typename: 'Bot', login: string }
    | { __typename: 'EnterpriseUserAccount', login: string }
    | { __typename: 'Mannequin', login: string }
    | { __typename: 'Organization', login: string }
    | { __typename: 'User', login: string }
   | null, commit: { oid: string } | null, comments: { totalCount: number } };

export type ReviewRepliesFragment = { replies: { nodes: Array<{ replyTo: { id: string } | null } | null> | null } };

export type SearchPullRequestsQueryVariables = Exact<{
  query: string;
  first: number;
}>;


export type SearchPullRequestsQuery = { rateLimit: { cost: number, limit: number, remaining: number, used: number, resetAt: string } | null, search: { nodes: Array<
      | { __typename: 'App' }
      | { __typename: 'Discussion' }
      | { __typename: 'Issue' }
      | { __typename: 'MarketplaceListing' }
      | { __typename: 'Organization' }
      | { __typename: 'PullRequest', number: number, title: string, state: PullRequestState, isDraft: boolean, author:
          | { __typename: 'Bot', login: string }
          | { __typename: 'EnterpriseUserAccount', login: string }
          | { __typename: 'Mannequin', login: string }
          | { __typename: 'Organization', login: string }
          | { __typename: 'User', login: string }
         | null, repository: { nameWithOwner: string } }
      | { __typename: 'Repository' }
      | { __typename: 'User' }
     | null> | null } };

export type StackLayersQueryVariables = Exact<{
  ids: Array<string> | string;
}>;


export type StackLayersQuery = { rateLimit: { cost: number, limit: number, remaining: number, used: number, resetAt: string } | null, nodes: Array<
    | { __typename: 'AddedToMergeQueueEvent' }
    | { __typename: 'AddedToProjectEvent' }
    | { __typename: 'AddedToProjectV2Event' }
    | { __typename: 'AddedToStackEvent' }
    | { __typename: 'App' }
    | { __typename: 'AssignedEvent' }
    | { __typename: 'AutoMergeDisabledEvent' }
    | { __typename: 'AutoMergeEnabledEvent' }
    | { __typename: 'AutoRebaseEnabledEvent' }
    | { __typename: 'AutoSquashEnabledEvent' }
    | { __typename: 'AutomaticBaseChangeFailedEvent' }
    | { __typename: 'AutomaticBaseChangeSucceededEvent' }
    | { __typename: 'BaseRefChangedEvent' }
    | { __typename: 'BaseRefDeletedEvent' }
    | { __typename: 'BaseRefForcePushedEvent' }
    | { __typename: 'Blob' }
    | { __typename: 'BlockedByAddedEvent' }
    | { __typename: 'BlockedByRemovedEvent' }
    | { __typename: 'BlockingAddedEvent' }
    | { __typename: 'BlockingRemovedEvent' }
    | { __typename: 'Bot' }
    | { __typename: 'BranchProtectionRule' }
    | { __typename: 'BypassForcePushAllowance' }
    | { __typename: 'BypassPullRequestAllowance' }
    | { __typename: 'CWE' }
    | { __typename: 'CheckRun' }
    | { __typename: 'CheckSuite' }
    | { __typename: 'ClosedEvent' }
    | { __typename: 'CodeOfConduct' }
    | { __typename: 'CommentDeletedEvent' }
    | { __typename: 'Commit' }
    | { __typename: 'CommitComment' }
    | { __typename: 'CommitCommentThread' }
    | { __typename: 'Comparison' }
    | { __typename: 'ConnectedEvent' }
    | { __typename: 'ConvertToDraftEvent' }
    | { __typename: 'ConvertedFromDraftEvent' }
    | { __typename: 'ConvertedNoteToIssueEvent' }
    | { __typename: 'ConvertedToDiscussionEvent' }
    | { __typename: 'CrossReferencedEvent' }
    | { __typename: 'DemilestonedEvent' }
    | { __typename: 'DependencyGraphManifest' }
    | { __typename: 'DeployKey' }
    | { __typename: 'DeployedEvent' }
    | { __typename: 'Deployment' }
    | { __typename: 'DeploymentEnvironmentChangedEvent' }
    | { __typename: 'DeploymentReview' }
    | { __typename: 'DeploymentStatus' }
    | { __typename: 'DisconnectedEvent' }
    | { __typename: 'Discussion' }
    | { __typename: 'DiscussionCategory' }
    | { __typename: 'DiscussionComment' }
    | { __typename: 'DiscussionPoll' }
    | { __typename: 'DiscussionPollOption' }
    | { __typename: 'DraftIssue' }
    | { __typename: 'Enterprise' }
    | { __typename: 'EnterpriseAdministratorInvitation' }
    | { __typename: 'EnterpriseIdentityProvider' }
    | { __typename: 'EnterpriseMemberInvitation' }
    | { __typename: 'EnterpriseRepositoryInfo' }
    | { __typename: 'EnterpriseServerInstallation' }
    | { __typename: 'EnterpriseServerUserAccount' }
    | { __typename: 'EnterpriseServerUserAccountEmail' }
    | { __typename: 'EnterpriseServerUserAccountsUpload' }
    | { __typename: 'EnterpriseTeam' }
    | { __typename: 'EnterpriseUserAccount' }
    | { __typename: 'Environment' }
    | { __typename: 'ExternalIdentity' }
    | { __typename: 'Gist' }
    | { __typename: 'GistComment' }
    | { __typename: 'HeadRefDeletedEvent' }
    | { __typename: 'HeadRefForcePushedEvent' }
    | { __typename: 'HeadRefRestoredEvent' }
    | { __typename: 'IpAllowListEntry' }
    | { __typename: 'Issue' }
    | { __typename: 'IssueComment' }
    | { __typename: 'IssueCommentPinnedEvent' }
    | { __typename: 'IssueCommentUnpinnedEvent' }
    | { __typename: 'IssueFieldAddedEvent' }
    | { __typename: 'IssueFieldChangedEvent' }
    | { __typename: 'IssueFieldDate' }
    | { __typename: 'IssueFieldDateValue' }
    | { __typename: 'IssueFieldMultiSelect' }
    | { __typename: 'IssueFieldMultiSelectValue' }
    | { __typename: 'IssueFieldNumber' }
    | { __typename: 'IssueFieldNumberValue' }
    | { __typename: 'IssueFieldRemovedEvent' }
    | { __typename: 'IssueFieldSingleSelect' }
    | { __typename: 'IssueFieldSingleSelectOption' }
    | { __typename: 'IssueFieldSingleSelectValue' }
    | { __typename: 'IssueFieldText' }
    | { __typename: 'IssueFieldTextValue' }
    | { __typename: 'IssueType' }
    | { __typename: 'IssueTypeAddedEvent' }
    | { __typename: 'IssueTypeChangedEvent' }
    | { __typename: 'IssueTypeRemovedEvent' }
    | { __typename: 'Label' }
    | { __typename: 'LabeledEvent' }
    | { __typename: 'Language' }
    | { __typename: 'License' }
    | { __typename: 'LinkedBranch' }
    | { __typename: 'LockedEvent' }
    | { __typename: 'Mannequin' }
    | { __typename: 'MarkedAsDuplicateEvent' }
    | { __typename: 'MarketplaceCategory' }
    | { __typename: 'MarketplaceListing' }
    | { __typename: 'MemberFeatureRequestNotification' }
    | { __typename: 'MembersCanDeleteReposClearAuditEntry' }
    | { __typename: 'MembersCanDeleteReposDisableAuditEntry' }
    | { __typename: 'MembersCanDeleteReposEnableAuditEntry' }
    | { __typename: 'MentionedEvent' }
    | { __typename: 'MergeQueue' }
    | { __typename: 'MergeQueueEntry' }
    | { __typename: 'MergedEvent' }
    | { __typename: 'MigrationSource' }
    | { __typename: 'Milestone' }
    | { __typename: 'MilestonedEvent' }
    | { __typename: 'MovedColumnsInProjectEvent' }
    | { __typename: 'OIDCProvider' }
    | { __typename: 'OauthApplicationCreateAuditEntry' }
    | { __typename: 'OrgAddBillingManagerAuditEntry' }
    | { __typename: 'OrgAddMemberAuditEntry' }
    | { __typename: 'OrgBlockUserAuditEntry' }
    | { __typename: 'OrgConfigDisableCollaboratorsOnlyAuditEntry' }
    | { __typename: 'OrgConfigEnableCollaboratorsOnlyAuditEntry' }
    | { __typename: 'OrgCreateAuditEntry' }
    | { __typename: 'OrgDisableOauthAppRestrictionsAuditEntry' }
    | { __typename: 'OrgDisableSamlAuditEntry' }
    | { __typename: 'OrgDisableTwoFactorRequirementAuditEntry' }
    | { __typename: 'OrgEnableOauthAppRestrictionsAuditEntry' }
    | { __typename: 'OrgEnableSamlAuditEntry' }
    | { __typename: 'OrgEnableTwoFactorRequirementAuditEntry' }
    | { __typename: 'OrgInviteMemberAuditEntry' }
    | { __typename: 'OrgInviteToBusinessAuditEntry' }
    | { __typename: 'OrgOauthAppAccessApprovedAuditEntry' }
    | { __typename: 'OrgOauthAppAccessBlockedAuditEntry' }
    | { __typename: 'OrgOauthAppAccessDeniedAuditEntry' }
    | { __typename: 'OrgOauthAppAccessRequestedAuditEntry' }
    | { __typename: 'OrgOauthAppAccessUnblockedAuditEntry' }
    | { __typename: 'OrgRemoveBillingManagerAuditEntry' }
    | { __typename: 'OrgRemoveMemberAuditEntry' }
    | { __typename: 'OrgRemoveOutsideCollaboratorAuditEntry' }
    | { __typename: 'OrgRestoreMemberAuditEntry' }
    | { __typename: 'OrgUnblockUserAuditEntry' }
    | { __typename: 'OrgUpdateDefaultRepositoryPermissionAuditEntry' }
    | { __typename: 'OrgUpdateMemberAuditEntry' }
    | { __typename: 'OrgUpdateMemberRepositoryCreationPermissionAuditEntry' }
    | { __typename: 'OrgUpdateMemberRepositoryInvitationPermissionAuditEntry' }
    | { __typename: 'Organization' }
    | { __typename: 'OrganizationIdentityProvider' }
    | { __typename: 'OrganizationInvitation' }
    | { __typename: 'OrganizationMigration' }
    | { __typename: 'Package' }
    | { __typename: 'PackageFile' }
    | { __typename: 'PackageTag' }
    | { __typename: 'PackageVersion' }
    | { __typename: 'ParentIssueAddedEvent' }
    | { __typename: 'ParentIssueRemovedEvent' }
    | { __typename: 'PendingAssigneeSuggestion' }
    | { __typename: 'PendingCloseSuggestion' }
    | { __typename: 'PendingFieldSuggestion' }
    | { __typename: 'PendingLabelSuggestion' }
    | { __typename: 'PendingTypeSuggestion' }
    | { __typename: 'PinnedDiscussion' }
    | { __typename: 'PinnedEnvironment' }
    | { __typename: 'PinnedEvent' }
    | { __typename: 'PinnedIssue' }
    | { __typename: 'PinnedIssueComment' }
    | { __typename: 'PrivateRepositoryForkingDisableAuditEntry' }
    | { __typename: 'PrivateRepositoryForkingEnableAuditEntry' }
    | { __typename: 'Project' }
    | { __typename: 'ProjectCard' }
    | { __typename: 'ProjectColumn' }
    | { __typename: 'ProjectV2' }
    | { __typename: 'ProjectV2Field' }
    | { __typename: 'ProjectV2Item' }
    | { __typename: 'ProjectV2ItemFieldDateValue' }
    | { __typename: 'ProjectV2ItemFieldIterationValue' }
    | { __typename: 'ProjectV2ItemFieldMultiSelectValue' }
    | { __typename: 'ProjectV2ItemFieldNumberValue' }
    | { __typename: 'ProjectV2ItemFieldSingleSelectValue' }
    | { __typename: 'ProjectV2ItemFieldTextValue' }
    | { __typename: 'ProjectV2ItemStatusChangedEvent' }
    | { __typename: 'ProjectV2IterationField' }
    | { __typename: 'ProjectV2MultiSelectField' }
    | { __typename: 'ProjectV2SingleSelectField' }
    | { __typename: 'ProjectV2StatusUpdate' }
    | { __typename: 'ProjectV2View' }
    | { __typename: 'ProjectV2Workflow' }
    | { __typename: 'PublicKey' }
    | { __typename: 'PullRequest', id: string, number: number, state: PullRequestState, headRefOid: string, reviewDecision: PullRequestReviewDecision | null, isInMergeQueue: boolean, statusCheckRollup: { state: StatusState } | null, mergeQueueEntry: { position: number, state: MergeQueueEntryState } | null, files: { totalCount: number, nodes: Array<{ viewerViewedState: FileViewedState } | null> | null } | null, reviewThreads: { totalCount: number, nodes: Array<{ isResolved: boolean } | null> | null }, movedFrom: { nodes: Array<
          | { __typename: 'AddedToMergeQueueEvent' }
          | { __typename: 'AddedToProjectEvent' }
          | { __typename: 'AddedToProjectV2Event' }
          | { __typename: 'AddedToStackEvent' }
          | { __typename: 'AssignedEvent' }
          | { __typename: 'AutoMergeDisabledEvent' }
          | { __typename: 'AutoMergeEnabledEvent' }
          | { __typename: 'AutoRebaseEnabledEvent' }
          | { __typename: 'AutoSquashEnabledEvent' }
          | { __typename: 'AutomaticBaseChangeFailedEvent' }
          | { __typename: 'AutomaticBaseChangeSucceededEvent', oldBase: string }
          | { __typename: 'BaseRefChangedEvent', previousRefName: string }
          | { __typename: 'BaseRefDeletedEvent' }
          | { __typename: 'BaseRefForcePushedEvent' }
          | { __typename: 'BlockedByAddedEvent' }
          | { __typename: 'BlockedByRemovedEvent' }
          | { __typename: 'BlockingAddedEvent' }
          | { __typename: 'BlockingRemovedEvent' }
          | { __typename: 'ClosedEvent' }
          | { __typename: 'CommentDeletedEvent' }
          | { __typename: 'ConnectedEvent' }
          | { __typename: 'ConvertToDraftEvent' }
          | { __typename: 'ConvertedFromDraftEvent' }
          | { __typename: 'ConvertedNoteToIssueEvent' }
          | { __typename: 'ConvertedToDiscussionEvent' }
          | { __typename: 'CrossReferencedEvent' }
          | { __typename: 'DemilestonedEvent' }
          | { __typename: 'DeployedEvent' }
          | { __typename: 'DeploymentEnvironmentChangedEvent' }
          | { __typename: 'DisconnectedEvent' }
          | { __typename: 'HeadRefDeletedEvent' }
          | { __typename: 'HeadRefForcePushedEvent' }
          | { __typename: 'HeadRefRestoredEvent' }
          | { __typename: 'IssueComment' }
          | { __typename: 'IssueCommentPinnedEvent' }
          | { __typename: 'IssueCommentUnpinnedEvent' }
          | { __typename: 'IssueFieldAddedEvent' }
          | { __typename: 'IssueFieldChangedEvent' }
          | { __typename: 'IssueFieldRemovedEvent' }
          | { __typename: 'IssueTypeAddedEvent' }
          | { __typename: 'IssueTypeChangedEvent' }
          | { __typename: 'IssueTypeRemovedEvent' }
          | { __typename: 'LabeledEvent' }
          | { __typename: 'LockedEvent' }
          | { __typename: 'MarkedAsDuplicateEvent' }
          | { __typename: 'MentionedEvent' }
          | { __typename: 'MergedEvent' }
          | { __typename: 'MilestonedEvent' }
          | { __typename: 'MovedColumnsInProjectEvent' }
          | { __typename: 'ParentIssueAddedEvent' }
          | { __typename: 'ParentIssueRemovedEvent' }
          | { __typename: 'PinnedEvent' }
          | { __typename: 'ProjectV2ItemStatusChangedEvent' }
          | { __typename: 'PullRequestCommit' }
          | { __typename: 'PullRequestCommitCommentThread' }
          | { __typename: 'PullRequestReview' }
          | { __typename: 'PullRequestReviewThread' }
          | { __typename: 'PullRequestRevisionMarker' }
          | { __typename: 'ReadyForReviewEvent' }
          | { __typename: 'ReferencedEvent' }
          | { __typename: 'RemovedFromMergeQueueEvent' }
          | { __typename: 'RemovedFromProjectEvent' }
          | { __typename: 'RemovedFromProjectV2Event' }
          | { __typename: 'RemovedFromStackEvent' }
          | { __typename: 'RenamedTitleEvent' }
          | { __typename: 'ReopenedEvent' }
          | { __typename: 'ReviewDismissedEvent' }
          | { __typename: 'ReviewRequestRemovedEvent' }
          | { __typename: 'ReviewRequestedEvent' }
          | { __typename: 'SubIssueAddedEvent' }
          | { __typename: 'SubIssueRemovedEvent' }
          | { __typename: 'SubscribedEvent' }
          | { __typename: 'TransferredEvent' }
          | { __typename: 'UnassignedEvent' }
          | { __typename: 'UnlabeledEvent' }
          | { __typename: 'UnlockedEvent' }
          | { __typename: 'UnmarkedAsDuplicateEvent' }
          | { __typename: 'UnpinnedEvent' }
          | { __typename: 'UnsubscribedEvent' }
          | { __typename: 'UserBlockedEvent' }
         | null> | null } }
    | { __typename: 'PullRequestCommit' }
    | { __typename: 'PullRequestCommitCommentThread' }
    | { __typename: 'PullRequestReview' }
    | { __typename: 'PullRequestReviewComment' }
    | { __typename: 'PullRequestReviewThread' }
    | { __typename: 'PullRequestStack' }
    | { __typename: 'PullRequestStackEntry' }
    | { __typename: 'PullRequestThread' }
    | { __typename: 'Push' }
    | { __typename: 'PushAllowance' }
    | { __typename: 'Query' }
    | { __typename: 'Reaction' }
    | { __typename: 'ReadyForReviewEvent' }
    | { __typename: 'Ref' }
    | { __typename: 'ReferencedEvent' }
    | { __typename: 'Release' }
    | { __typename: 'ReleaseAsset' }
    | { __typename: 'RemovedFromMergeQueueEvent' }
    | { __typename: 'RemovedFromProjectEvent' }
    | { __typename: 'RemovedFromProjectV2Event' }
    | { __typename: 'RemovedFromStackEvent' }
    | { __typename: 'RenamedTitleEvent' }
    | { __typename: 'ReopenedEvent' }
    | { __typename: 'RepoAccessAuditEntry' }
    | { __typename: 'RepoAddMemberAuditEntry' }
    | { __typename: 'RepoAddTopicAuditEntry' }
    | { __typename: 'RepoArchivedAuditEntry' }
    | { __typename: 'RepoChangeMergeSettingAuditEntry' }
    | { __typename: 'RepoConfigDisableAnonymousGitAccessAuditEntry' }
    | { __typename: 'RepoConfigDisableCollaboratorsOnlyAuditEntry' }
    | { __typename: 'RepoConfigDisableContributorsOnlyAuditEntry' }
    | { __typename: 'RepoConfigDisableSockpuppetDisallowedAuditEntry' }
    | { __typename: 'RepoConfigEnableAnonymousGitAccessAuditEntry' }
    | { __typename: 'RepoConfigEnableCollaboratorsOnlyAuditEntry' }
    | { __typename: 'RepoConfigEnableContributorsOnlyAuditEntry' }
    | { __typename: 'RepoConfigEnableSockpuppetDisallowedAuditEntry' }
    | { __typename: 'RepoConfigLockAnonymousGitAccessAuditEntry' }
    | { __typename: 'RepoConfigUnlockAnonymousGitAccessAuditEntry' }
    | { __typename: 'RepoCreateAuditEntry' }
    | { __typename: 'RepoDestroyAuditEntry' }
    | { __typename: 'RepoRemoveMemberAuditEntry' }
    | { __typename: 'RepoRemoveTopicAuditEntry' }
    | { __typename: 'Repository' }
    | { __typename: 'RepositoryCustomProperty' }
    | { __typename: 'RepositoryInvitation' }
    | { __typename: 'RepositoryMigration' }
    | { __typename: 'RepositoryRule' }
    | { __typename: 'RepositoryRuleset' }
    | { __typename: 'RepositoryRulesetBypassActor' }
    | { __typename: 'RepositoryTopic' }
    | { __typename: 'RepositoryVisibilityChangeDisableAuditEntry' }
    | { __typename: 'RepositoryVisibilityChangeEnableAuditEntry' }
    | { __typename: 'RepositoryVulnerabilityAlert' }
    | { __typename: 'ReviewDismissalAllowance' }
    | { __typename: 'ReviewDismissedEvent' }
    | { __typename: 'ReviewRequest' }
    | { __typename: 'ReviewRequestRemovedEvent' }
    | { __typename: 'ReviewRequestedEvent' }
    | { __typename: 'SavedReply' }
    | { __typename: 'SecurityAdvisory' }
    | { __typename: 'SponsorsActivity' }
    | { __typename: 'SponsorsListing' }
    | { __typename: 'SponsorsListingFeaturedItem' }
    | { __typename: 'SponsorsTier' }
    | { __typename: 'Sponsorship' }
    | { __typename: 'SponsorshipNewsletter' }
    | { __typename: 'Status' }
    | { __typename: 'StatusCheckRollup' }
    | { __typename: 'StatusContext' }
    | { __typename: 'SubIssueAddedEvent' }
    | { __typename: 'SubIssueRemovedEvent' }
    | { __typename: 'SubscribedEvent' }
    | { __typename: 'Tag' }
    | { __typename: 'Team' }
    | { __typename: 'TeamAddMemberAuditEntry' }
    | { __typename: 'TeamAddRepositoryAuditEntry' }
    | { __typename: 'TeamChangeParentTeamAuditEntry' }
    | { __typename: 'TeamRemoveMemberAuditEntry' }
    | { __typename: 'TeamRemoveRepositoryAuditEntry' }
    | { __typename: 'Topic' }
    | { __typename: 'TransferredEvent' }
    | { __typename: 'Tree' }
    | { __typename: 'UnassignedEvent' }
    | { __typename: 'UnlabeledEvent' }
    | { __typename: 'UnlockedEvent' }
    | { __typename: 'UnmarkedAsDuplicateEvent' }
    | { __typename: 'UnpinnedEvent' }
    | { __typename: 'UnsubscribedEvent' }
    | { __typename: 'User' }
    | { __typename: 'UserBlockedEvent' }
    | { __typename: 'UserContentEdit' }
    | { __typename: 'UserList' }
    | { __typename: 'UserNamespaceRepository' }
    | { __typename: 'UserStatus' }
    | { __typename: 'VerifiableDomain' }
    | { __typename: 'Workflow' }
    | { __typename: 'WorkflowRun' }
    | { __typename: 'WorkflowRunFile' }
   | null> };

export type StackNeighboursQueryVariables = Exact<{
  owner: string;
  name: string;
  ids: Array<string> | string;
  first: number;
  base0: string | null | undefined;
  head0: string | null | undefined;
  after0: string | null | undefined;
  ask0: boolean;
  base1: string | null | undefined;
  head1: string | null | undefined;
  after1: string | null | undefined;
  ask1: boolean;
  base2: string | null | undefined;
  head2: string | null | undefined;
  after2: string | null | undefined;
  ask2: boolean;
  base3: string | null | undefined;
  head3: string | null | undefined;
  after3: string | null | undefined;
  ask3: boolean;
  base4: string | null | undefined;
  head4: string | null | undefined;
  after4: string | null | undefined;
  ask4: boolean;
  base5: string | null | undefined;
  head5: string | null | undefined;
  after5: string | null | undefined;
  ask5: boolean;
  base6: string | null | undefined;
  head6: string | null | undefined;
  after6: string | null | undefined;
  ask6: boolean;
  base7: string | null | undefined;
  head7: string | null | undefined;
  after7: string | null | undefined;
  ask7: boolean;
  base8: string | null | undefined;
  head8: string | null | undefined;
  after8: string | null | undefined;
  ask8: boolean;
  base9: string | null | undefined;
  head9: string | null | undefined;
  after9: string | null | undefined;
  ask9: boolean;
}>;


export type StackNeighboursQuery = { rateLimit: { cost: number, limit: number, remaining: number, used: number, resetAt: string } | null, repository: { id: string, defaultBranchRef: { name: string } | null, branch0?: { pageInfo: { hasNextPage: boolean, endCursor: string | null }, nodes: Array<{ id: string, number: number, title: string, isDraft: boolean, createdAt: string, baseRefName: string, headRefName: string, headRefOid: string, isCrossRepository: boolean, author:
          | { __typename: 'Bot', login: string }
          | { __typename: 'EnterpriseUserAccount', login: string }
          | { __typename: 'Mannequin', login: string }
          | { __typename: 'Organization', login: string }
          | { __typename: 'User', login: string }
         | null, baseRef: { target:
            | { __typename: 'Blob', oid: string }
            | { __typename: 'Commit', oid: string }
            | { __typename: 'Tag', oid: string }
            | { __typename: 'Tree', oid: string }
           | null, refUpdateRule: { pattern: string } | null } | null, headRef: { refUpdateRule: { pattern: string } | null } | null, commits: { totalCount: number, nodes: Array<{ commit: { id: string, oid: string } } | null> | null }, stackEntry: { position: number, stack: { number: number, size: number, baseRefName: string } | null } | null } | null> | null }, branch1?: { pageInfo: { hasNextPage: boolean, endCursor: string | null }, nodes: Array<{ id: string, number: number, title: string, isDraft: boolean, createdAt: string, baseRefName: string, headRefName: string, headRefOid: string, isCrossRepository: boolean, author:
          | { __typename: 'Bot', login: string }
          | { __typename: 'EnterpriseUserAccount', login: string }
          | { __typename: 'Mannequin', login: string }
          | { __typename: 'Organization', login: string }
          | { __typename: 'User', login: string }
         | null, baseRef: { target:
            | { __typename: 'Blob', oid: string }
            | { __typename: 'Commit', oid: string }
            | { __typename: 'Tag', oid: string }
            | { __typename: 'Tree', oid: string }
           | null, refUpdateRule: { pattern: string } | null } | null, headRef: { refUpdateRule: { pattern: string } | null } | null, commits: { totalCount: number, nodes: Array<{ commit: { id: string, oid: string } } | null> | null }, stackEntry: { position: number, stack: { number: number, size: number, baseRefName: string } | null } | null } | null> | null }, branch2?: { pageInfo: { hasNextPage: boolean, endCursor: string | null }, nodes: Array<{ id: string, number: number, title: string, isDraft: boolean, createdAt: string, baseRefName: string, headRefName: string, headRefOid: string, isCrossRepository: boolean, author:
          | { __typename: 'Bot', login: string }
          | { __typename: 'EnterpriseUserAccount', login: string }
          | { __typename: 'Mannequin', login: string }
          | { __typename: 'Organization', login: string }
          | { __typename: 'User', login: string }
         | null, baseRef: { target:
            | { __typename: 'Blob', oid: string }
            | { __typename: 'Commit', oid: string }
            | { __typename: 'Tag', oid: string }
            | { __typename: 'Tree', oid: string }
           | null, refUpdateRule: { pattern: string } | null } | null, headRef: { refUpdateRule: { pattern: string } | null } | null, commits: { totalCount: number, nodes: Array<{ commit: { id: string, oid: string } } | null> | null }, stackEntry: { position: number, stack: { number: number, size: number, baseRefName: string } | null } | null } | null> | null }, branch3?: { pageInfo: { hasNextPage: boolean, endCursor: string | null }, nodes: Array<{ id: string, number: number, title: string, isDraft: boolean, createdAt: string, baseRefName: string, headRefName: string, headRefOid: string, isCrossRepository: boolean, author:
          | { __typename: 'Bot', login: string }
          | { __typename: 'EnterpriseUserAccount', login: string }
          | { __typename: 'Mannequin', login: string }
          | { __typename: 'Organization', login: string }
          | { __typename: 'User', login: string }
         | null, baseRef: { target:
            | { __typename: 'Blob', oid: string }
            | { __typename: 'Commit', oid: string }
            | { __typename: 'Tag', oid: string }
            | { __typename: 'Tree', oid: string }
           | null, refUpdateRule: { pattern: string } | null } | null, headRef: { refUpdateRule: { pattern: string } | null } | null, commits: { totalCount: number, nodes: Array<{ commit: { id: string, oid: string } } | null> | null }, stackEntry: { position: number, stack: { number: number, size: number, baseRefName: string } | null } | null } | null> | null }, branch4?: { pageInfo: { hasNextPage: boolean, endCursor: string | null }, nodes: Array<{ id: string, number: number, title: string, isDraft: boolean, createdAt: string, baseRefName: string, headRefName: string, headRefOid: string, isCrossRepository: boolean, author:
          | { __typename: 'Bot', login: string }
          | { __typename: 'EnterpriseUserAccount', login: string }
          | { __typename: 'Mannequin', login: string }
          | { __typename: 'Organization', login: string }
          | { __typename: 'User', login: string }
         | null, baseRef: { target:
            | { __typename: 'Blob', oid: string }
            | { __typename: 'Commit', oid: string }
            | { __typename: 'Tag', oid: string }
            | { __typename: 'Tree', oid: string }
           | null, refUpdateRule: { pattern: string } | null } | null, headRef: { refUpdateRule: { pattern: string } | null } | null, commits: { totalCount: number, nodes: Array<{ commit: { id: string, oid: string } } | null> | null }, stackEntry: { position: number, stack: { number: number, size: number, baseRefName: string } | null } | null } | null> | null }, branch5?: { pageInfo: { hasNextPage: boolean, endCursor: string | null }, nodes: Array<{ id: string, number: number, title: string, isDraft: boolean, createdAt: string, baseRefName: string, headRefName: string, headRefOid: string, isCrossRepository: boolean, author:
          | { __typename: 'Bot', login: string }
          | { __typename: 'EnterpriseUserAccount', login: string }
          | { __typename: 'Mannequin', login: string }
          | { __typename: 'Organization', login: string }
          | { __typename: 'User', login: string }
         | null, baseRef: { target:
            | { __typename: 'Blob', oid: string }
            | { __typename: 'Commit', oid: string }
            | { __typename: 'Tag', oid: string }
            | { __typename: 'Tree', oid: string }
           | null, refUpdateRule: { pattern: string } | null } | null, headRef: { refUpdateRule: { pattern: string } | null } | null, commits: { totalCount: number, nodes: Array<{ commit: { id: string, oid: string } } | null> | null }, stackEntry: { position: number, stack: { number: number, size: number, baseRefName: string } | null } | null } | null> | null }, branch6?: { pageInfo: { hasNextPage: boolean, endCursor: string | null }, nodes: Array<{ id: string, number: number, title: string, isDraft: boolean, createdAt: string, baseRefName: string, headRefName: string, headRefOid: string, isCrossRepository: boolean, author:
          | { __typename: 'Bot', login: string }
          | { __typename: 'EnterpriseUserAccount', login: string }
          | { __typename: 'Mannequin', login: string }
          | { __typename: 'Organization', login: string }
          | { __typename: 'User', login: string }
         | null, baseRef: { target:
            | { __typename: 'Blob', oid: string }
            | { __typename: 'Commit', oid: string }
            | { __typename: 'Tag', oid: string }
            | { __typename: 'Tree', oid: string }
           | null, refUpdateRule: { pattern: string } | null } | null, headRef: { refUpdateRule: { pattern: string } | null } | null, commits: { totalCount: number, nodes: Array<{ commit: { id: string, oid: string } } | null> | null }, stackEntry: { position: number, stack: { number: number, size: number, baseRefName: string } | null } | null } | null> | null }, branch7?: { pageInfo: { hasNextPage: boolean, endCursor: string | null }, nodes: Array<{ id: string, number: number, title: string, isDraft: boolean, createdAt: string, baseRefName: string, headRefName: string, headRefOid: string, isCrossRepository: boolean, author:
          | { __typename: 'Bot', login: string }
          | { __typename: 'EnterpriseUserAccount', login: string }
          | { __typename: 'Mannequin', login: string }
          | { __typename: 'Organization', login: string }
          | { __typename: 'User', login: string }
         | null, baseRef: { target:
            | { __typename: 'Blob', oid: string }
            | { __typename: 'Commit', oid: string }
            | { __typename: 'Tag', oid: string }
            | { __typename: 'Tree', oid: string }
           | null, refUpdateRule: { pattern: string } | null } | null, headRef: { refUpdateRule: { pattern: string } | null } | null, commits: { totalCount: number, nodes: Array<{ commit: { id: string, oid: string } } | null> | null }, stackEntry: { position: number, stack: { number: number, size: number, baseRefName: string } | null } | null } | null> | null }, branch8?: { pageInfo: { hasNextPage: boolean, endCursor: string | null }, nodes: Array<{ id: string, number: number, title: string, isDraft: boolean, createdAt: string, baseRefName: string, headRefName: string, headRefOid: string, isCrossRepository: boolean, author:
          | { __typename: 'Bot', login: string }
          | { __typename: 'EnterpriseUserAccount', login: string }
          | { __typename: 'Mannequin', login: string }
          | { __typename: 'Organization', login: string }
          | { __typename: 'User', login: string }
         | null, baseRef: { target:
            | { __typename: 'Blob', oid: string }
            | { __typename: 'Commit', oid: string }
            | { __typename: 'Tag', oid: string }
            | { __typename: 'Tree', oid: string }
           | null, refUpdateRule: { pattern: string } | null } | null, headRef: { refUpdateRule: { pattern: string } | null } | null, commits: { totalCount: number, nodes: Array<{ commit: { id: string, oid: string } } | null> | null }, stackEntry: { position: number, stack: { number: number, size: number, baseRefName: string } | null } | null } | null> | null }, branch9?: { pageInfo: { hasNextPage: boolean, endCursor: string | null }, nodes: Array<{ id: string, number: number, title: string, isDraft: boolean, createdAt: string, baseRefName: string, headRefName: string, headRefOid: string, isCrossRepository: boolean, author:
          | { __typename: 'Bot', login: string }
          | { __typename: 'EnterpriseUserAccount', login: string }
          | { __typename: 'Mannequin', login: string }
          | { __typename: 'Organization', login: string }
          | { __typename: 'User', login: string }
         | null, baseRef: { target:
            | { __typename: 'Blob', oid: string }
            | { __typename: 'Commit', oid: string }
            | { __typename: 'Tag', oid: string }
            | { __typename: 'Tree', oid: string }
           | null, refUpdateRule: { pattern: string } | null } | null, headRef: { refUpdateRule: { pattern: string } | null } | null, commits: { totalCount: number, nodes: Array<{ commit: { id: string, oid: string } } | null> | null }, stackEntry: { position: number, stack: { number: number, size: number, baseRefName: string } | null } | null } | null> | null } } | null, nodes: Array<
    | { __typename: 'AddedToMergeQueueEvent' }
    | { __typename: 'AddedToProjectEvent' }
    | { __typename: 'AddedToProjectV2Event' }
    | { __typename: 'AddedToStackEvent' }
    | { __typename: 'App' }
    | { __typename: 'AssignedEvent' }
    | { __typename: 'AutoMergeDisabledEvent' }
    | { __typename: 'AutoMergeEnabledEvent' }
    | { __typename: 'AutoRebaseEnabledEvent' }
    | { __typename: 'AutoSquashEnabledEvent' }
    | { __typename: 'AutomaticBaseChangeFailedEvent' }
    | { __typename: 'AutomaticBaseChangeSucceededEvent' }
    | { __typename: 'BaseRefChangedEvent' }
    | { __typename: 'BaseRefDeletedEvent' }
    | { __typename: 'BaseRefForcePushedEvent' }
    | { __typename: 'Blob' }
    | { __typename: 'BlockedByAddedEvent' }
    | { __typename: 'BlockedByRemovedEvent' }
    | { __typename: 'BlockingAddedEvent' }
    | { __typename: 'BlockingRemovedEvent' }
    | { __typename: 'Bot' }
    | { __typename: 'BranchProtectionRule' }
    | { __typename: 'BypassForcePushAllowance' }
    | { __typename: 'BypassPullRequestAllowance' }
    | { __typename: 'CWE' }
    | { __typename: 'CheckRun' }
    | { __typename: 'CheckSuite' }
    | { __typename: 'ClosedEvent' }
    | { __typename: 'CodeOfConduct' }
    | { __typename: 'CommentDeletedEvent' }
    | { __typename: 'Commit' }
    | { __typename: 'CommitComment' }
    | { __typename: 'CommitCommentThread' }
    | { __typename: 'Comparison' }
    | { __typename: 'ConnectedEvent' }
    | { __typename: 'ConvertToDraftEvent' }
    | { __typename: 'ConvertedFromDraftEvent' }
    | { __typename: 'ConvertedNoteToIssueEvent' }
    | { __typename: 'ConvertedToDiscussionEvent' }
    | { __typename: 'CrossReferencedEvent' }
    | { __typename: 'DemilestonedEvent' }
    | { __typename: 'DependencyGraphManifest' }
    | { __typename: 'DeployKey' }
    | { __typename: 'DeployedEvent' }
    | { __typename: 'Deployment' }
    | { __typename: 'DeploymentEnvironmentChangedEvent' }
    | { __typename: 'DeploymentReview' }
    | { __typename: 'DeploymentStatus' }
    | { __typename: 'DisconnectedEvent' }
    | { __typename: 'Discussion' }
    | { __typename: 'DiscussionCategory' }
    | { __typename: 'DiscussionComment' }
    | { __typename: 'DiscussionPoll' }
    | { __typename: 'DiscussionPollOption' }
    | { __typename: 'DraftIssue' }
    | { __typename: 'Enterprise' }
    | { __typename: 'EnterpriseAdministratorInvitation' }
    | { __typename: 'EnterpriseIdentityProvider' }
    | { __typename: 'EnterpriseMemberInvitation' }
    | { __typename: 'EnterpriseRepositoryInfo' }
    | { __typename: 'EnterpriseServerInstallation' }
    | { __typename: 'EnterpriseServerUserAccount' }
    | { __typename: 'EnterpriseServerUserAccountEmail' }
    | { __typename: 'EnterpriseServerUserAccountsUpload' }
    | { __typename: 'EnterpriseTeam' }
    | { __typename: 'EnterpriseUserAccount' }
    | { __typename: 'Environment' }
    | { __typename: 'ExternalIdentity' }
    | { __typename: 'Gist' }
    | { __typename: 'GistComment' }
    | { __typename: 'HeadRefDeletedEvent' }
    | { __typename: 'HeadRefForcePushedEvent' }
    | { __typename: 'HeadRefRestoredEvent' }
    | { __typename: 'IpAllowListEntry' }
    | { __typename: 'Issue' }
    | { __typename: 'IssueComment' }
    | { __typename: 'IssueCommentPinnedEvent' }
    | { __typename: 'IssueCommentUnpinnedEvent' }
    | { __typename: 'IssueFieldAddedEvent' }
    | { __typename: 'IssueFieldChangedEvent' }
    | { __typename: 'IssueFieldDate' }
    | { __typename: 'IssueFieldDateValue' }
    | { __typename: 'IssueFieldMultiSelect' }
    | { __typename: 'IssueFieldMultiSelectValue' }
    | { __typename: 'IssueFieldNumber' }
    | { __typename: 'IssueFieldNumberValue' }
    | { __typename: 'IssueFieldRemovedEvent' }
    | { __typename: 'IssueFieldSingleSelect' }
    | { __typename: 'IssueFieldSingleSelectOption' }
    | { __typename: 'IssueFieldSingleSelectValue' }
    | { __typename: 'IssueFieldText' }
    | { __typename: 'IssueFieldTextValue' }
    | { __typename: 'IssueType' }
    | { __typename: 'IssueTypeAddedEvent' }
    | { __typename: 'IssueTypeChangedEvent' }
    | { __typename: 'IssueTypeRemovedEvent' }
    | { __typename: 'Label' }
    | { __typename: 'LabeledEvent' }
    | { __typename: 'Language' }
    | { __typename: 'License' }
    | { __typename: 'LinkedBranch' }
    | { __typename: 'LockedEvent' }
    | { __typename: 'Mannequin' }
    | { __typename: 'MarkedAsDuplicateEvent' }
    | { __typename: 'MarketplaceCategory' }
    | { __typename: 'MarketplaceListing' }
    | { __typename: 'MemberFeatureRequestNotification' }
    | { __typename: 'MembersCanDeleteReposClearAuditEntry' }
    | { __typename: 'MembersCanDeleteReposDisableAuditEntry' }
    | { __typename: 'MembersCanDeleteReposEnableAuditEntry' }
    | { __typename: 'MentionedEvent' }
    | { __typename: 'MergeQueue' }
    | { __typename: 'MergeQueueEntry' }
    | { __typename: 'MergedEvent' }
    | { __typename: 'MigrationSource' }
    | { __typename: 'Milestone' }
    | { __typename: 'MilestonedEvent' }
    | { __typename: 'MovedColumnsInProjectEvent' }
    | { __typename: 'OIDCProvider' }
    | { __typename: 'OauthApplicationCreateAuditEntry' }
    | { __typename: 'OrgAddBillingManagerAuditEntry' }
    | { __typename: 'OrgAddMemberAuditEntry' }
    | { __typename: 'OrgBlockUserAuditEntry' }
    | { __typename: 'OrgConfigDisableCollaboratorsOnlyAuditEntry' }
    | { __typename: 'OrgConfigEnableCollaboratorsOnlyAuditEntry' }
    | { __typename: 'OrgCreateAuditEntry' }
    | { __typename: 'OrgDisableOauthAppRestrictionsAuditEntry' }
    | { __typename: 'OrgDisableSamlAuditEntry' }
    | { __typename: 'OrgDisableTwoFactorRequirementAuditEntry' }
    | { __typename: 'OrgEnableOauthAppRestrictionsAuditEntry' }
    | { __typename: 'OrgEnableSamlAuditEntry' }
    | { __typename: 'OrgEnableTwoFactorRequirementAuditEntry' }
    | { __typename: 'OrgInviteMemberAuditEntry' }
    | { __typename: 'OrgInviteToBusinessAuditEntry' }
    | { __typename: 'OrgOauthAppAccessApprovedAuditEntry' }
    | { __typename: 'OrgOauthAppAccessBlockedAuditEntry' }
    | { __typename: 'OrgOauthAppAccessDeniedAuditEntry' }
    | { __typename: 'OrgOauthAppAccessRequestedAuditEntry' }
    | { __typename: 'OrgOauthAppAccessUnblockedAuditEntry' }
    | { __typename: 'OrgRemoveBillingManagerAuditEntry' }
    | { __typename: 'OrgRemoveMemberAuditEntry' }
    | { __typename: 'OrgRemoveOutsideCollaboratorAuditEntry' }
    | { __typename: 'OrgRestoreMemberAuditEntry' }
    | { __typename: 'OrgUnblockUserAuditEntry' }
    | { __typename: 'OrgUpdateDefaultRepositoryPermissionAuditEntry' }
    | { __typename: 'OrgUpdateMemberAuditEntry' }
    | { __typename: 'OrgUpdateMemberRepositoryCreationPermissionAuditEntry' }
    | { __typename: 'OrgUpdateMemberRepositoryInvitationPermissionAuditEntry' }
    | { __typename: 'Organization' }
    | { __typename: 'OrganizationIdentityProvider' }
    | { __typename: 'OrganizationInvitation' }
    | { __typename: 'OrganizationMigration' }
    | { __typename: 'Package' }
    | { __typename: 'PackageFile' }
    | { __typename: 'PackageTag' }
    | { __typename: 'PackageVersion' }
    | { __typename: 'ParentIssueAddedEvent' }
    | { __typename: 'ParentIssueRemovedEvent' }
    | { __typename: 'PendingAssigneeSuggestion' }
    | { __typename: 'PendingCloseSuggestion' }
    | { __typename: 'PendingFieldSuggestion' }
    | { __typename: 'PendingLabelSuggestion' }
    | { __typename: 'PendingTypeSuggestion' }
    | { __typename: 'PinnedDiscussion' }
    | { __typename: 'PinnedEnvironment' }
    | { __typename: 'PinnedEvent' }
    | { __typename: 'PinnedIssue' }
    | { __typename: 'PinnedIssueComment' }
    | { __typename: 'PrivateRepositoryForkingDisableAuditEntry' }
    | { __typename: 'PrivateRepositoryForkingEnableAuditEntry' }
    | { __typename: 'Project' }
    | { __typename: 'ProjectCard' }
    | { __typename: 'ProjectColumn' }
    | { __typename: 'ProjectV2' }
    | { __typename: 'ProjectV2Field' }
    | { __typename: 'ProjectV2Item' }
    | { __typename: 'ProjectV2ItemFieldDateValue' }
    | { __typename: 'ProjectV2ItemFieldIterationValue' }
    | { __typename: 'ProjectV2ItemFieldMultiSelectValue' }
    | { __typename: 'ProjectV2ItemFieldNumberValue' }
    | { __typename: 'ProjectV2ItemFieldSingleSelectValue' }
    | { __typename: 'ProjectV2ItemFieldTextValue' }
    | { __typename: 'ProjectV2ItemStatusChangedEvent' }
    | { __typename: 'ProjectV2IterationField' }
    | { __typename: 'ProjectV2MultiSelectField' }
    | { __typename: 'ProjectV2SingleSelectField' }
    | { __typename: 'ProjectV2StatusUpdate' }
    | { __typename: 'ProjectV2View' }
    | { __typename: 'ProjectV2Workflow' }
    | { __typename: 'PublicKey' }
    | { __typename: 'PullRequest', state: PullRequestState, id: string, number: number, title: string, isDraft: boolean, createdAt: string, baseRefName: string, headRefName: string, headRefOid: string, isCrossRepository: boolean, mergeCommit: { oid: string, parents: { nodes: Array<{ oid: string } | null> | null } } | null, inStack: { stack: { entries: { nodes: Array<{ pullRequest: { id: string, number: number, state: PullRequestState } | null } | null> | null } } | null } | null, author:
        | { __typename: 'Bot', login: string }
        | { __typename: 'EnterpriseUserAccount', login: string }
        | { __typename: 'Mannequin', login: string }
        | { __typename: 'Organization', login: string }
        | { __typename: 'User', login: string }
       | null, baseRef: { target:
          | { __typename: 'Blob', oid: string }
          | { __typename: 'Commit', oid: string }
          | { __typename: 'Tag', oid: string }
          | { __typename: 'Tree', oid: string }
         | null, refUpdateRule: { pattern: string } | null } | null, headRef: { refUpdateRule: { pattern: string } | null } | null, commits: { totalCount: number, nodes: Array<{ commit: { id: string, oid: string } } | null> | null }, stackEntry: { position: number, stack: { number: number, size: number, baseRefName: string } | null } | null }
    | { __typename: 'PullRequestCommit' }
    | { __typename: 'PullRequestCommitCommentThread' }
    | { __typename: 'PullRequestReview' }
    | { __typename: 'PullRequestReviewComment' }
    | { __typename: 'PullRequestReviewThread' }
    | { __typename: 'PullRequestStack' }
    | { __typename: 'PullRequestStackEntry' }
    | { __typename: 'PullRequestThread' }
    | { __typename: 'Push' }
    | { __typename: 'PushAllowance' }
    | { __typename: 'Query' }
    | { __typename: 'Reaction' }
    | { __typename: 'ReadyForReviewEvent' }
    | { __typename: 'Ref' }
    | { __typename: 'ReferencedEvent' }
    | { __typename: 'Release' }
    | { __typename: 'ReleaseAsset' }
    | { __typename: 'RemovedFromMergeQueueEvent' }
    | { __typename: 'RemovedFromProjectEvent' }
    | { __typename: 'RemovedFromProjectV2Event' }
    | { __typename: 'RemovedFromStackEvent' }
    | { __typename: 'RenamedTitleEvent' }
    | { __typename: 'ReopenedEvent' }
    | { __typename: 'RepoAccessAuditEntry' }
    | { __typename: 'RepoAddMemberAuditEntry' }
    | { __typename: 'RepoAddTopicAuditEntry' }
    | { __typename: 'RepoArchivedAuditEntry' }
    | { __typename: 'RepoChangeMergeSettingAuditEntry' }
    | { __typename: 'RepoConfigDisableAnonymousGitAccessAuditEntry' }
    | { __typename: 'RepoConfigDisableCollaboratorsOnlyAuditEntry' }
    | { __typename: 'RepoConfigDisableContributorsOnlyAuditEntry' }
    | { __typename: 'RepoConfigDisableSockpuppetDisallowedAuditEntry' }
    | { __typename: 'RepoConfigEnableAnonymousGitAccessAuditEntry' }
    | { __typename: 'RepoConfigEnableCollaboratorsOnlyAuditEntry' }
    | { __typename: 'RepoConfigEnableContributorsOnlyAuditEntry' }
    | { __typename: 'RepoConfigEnableSockpuppetDisallowedAuditEntry' }
    | { __typename: 'RepoConfigLockAnonymousGitAccessAuditEntry' }
    | { __typename: 'RepoConfigUnlockAnonymousGitAccessAuditEntry' }
    | { __typename: 'RepoCreateAuditEntry' }
    | { __typename: 'RepoDestroyAuditEntry' }
    | { __typename: 'RepoRemoveMemberAuditEntry' }
    | { __typename: 'RepoRemoveTopicAuditEntry' }
    | { __typename: 'Repository' }
    | { __typename: 'RepositoryCustomProperty' }
    | { __typename: 'RepositoryInvitation' }
    | { __typename: 'RepositoryMigration' }
    | { __typename: 'RepositoryRule' }
    | { __typename: 'RepositoryRuleset' }
    | { __typename: 'RepositoryRulesetBypassActor' }
    | { __typename: 'RepositoryTopic' }
    | { __typename: 'RepositoryVisibilityChangeDisableAuditEntry' }
    | { __typename: 'RepositoryVisibilityChangeEnableAuditEntry' }
    | { __typename: 'RepositoryVulnerabilityAlert' }
    | { __typename: 'ReviewDismissalAllowance' }
    | { __typename: 'ReviewDismissedEvent' }
    | { __typename: 'ReviewRequest' }
    | { __typename: 'ReviewRequestRemovedEvent' }
    | { __typename: 'ReviewRequestedEvent' }
    | { __typename: 'SavedReply' }
    | { __typename: 'SecurityAdvisory' }
    | { __typename: 'SponsorsActivity' }
    | { __typename: 'SponsorsListing' }
    | { __typename: 'SponsorsListingFeaturedItem' }
    | { __typename: 'SponsorsTier' }
    | { __typename: 'Sponsorship' }
    | { __typename: 'SponsorshipNewsletter' }
    | { __typename: 'Status' }
    | { __typename: 'StatusCheckRollup' }
    | { __typename: 'StatusContext' }
    | { __typename: 'SubIssueAddedEvent' }
    | { __typename: 'SubIssueRemovedEvent' }
    | { __typename: 'SubscribedEvent' }
    | { __typename: 'Tag' }
    | { __typename: 'Team' }
    | { __typename: 'TeamAddMemberAuditEntry' }
    | { __typename: 'TeamAddRepositoryAuditEntry' }
    | { __typename: 'TeamChangeParentTeamAuditEntry' }
    | { __typename: 'TeamRemoveMemberAuditEntry' }
    | { __typename: 'TeamRemoveRepositoryAuditEntry' }
    | { __typename: 'Topic' }
    | { __typename: 'TransferredEvent' }
    | { __typename: 'Tree' }
    | { __typename: 'UnassignedEvent' }
    | { __typename: 'UnlabeledEvent' }
    | { __typename: 'UnlockedEvent' }
    | { __typename: 'UnmarkedAsDuplicateEvent' }
    | { __typename: 'UnpinnedEvent' }
    | { __typename: 'UnsubscribedEvent' }
    | { __typename: 'User' }
    | { __typename: 'UserBlockedEvent' }
    | { __typename: 'UserContentEdit' }
    | { __typename: 'UserList' }
    | { __typename: 'UserNamespaceRepository' }
    | { __typename: 'UserStatus' }
    | { __typename: 'VerifiableDomain' }
    | { __typename: 'Workflow' }
    | { __typename: 'WorkflowRun' }
    | { __typename: 'WorkflowRunFile' }
   | null> };

export type OpenPullRequestPageFragment = { pageInfo: { hasNextPage: boolean, endCursor: string | null }, nodes: Array<{ id: string, number: number, title: string, isDraft: boolean, createdAt: string, baseRefName: string, headRefName: string, headRefOid: string, isCrossRepository: boolean, author:
      | { __typename: 'Bot', login: string }
      | { __typename: 'EnterpriseUserAccount', login: string }
      | { __typename: 'Mannequin', login: string }
      | { __typename: 'Organization', login: string }
      | { __typename: 'User', login: string }
     | null, baseRef: { target:
        | { __typename: 'Blob', oid: string }
        | { __typename: 'Commit', oid: string }
        | { __typename: 'Tag', oid: string }
        | { __typename: 'Tree', oid: string }
       | null, refUpdateRule: { pattern: string } | null } | null, headRef: { refUpdateRule: { pattern: string } | null } | null, commits: { totalCount: number, nodes: Array<{ commit: { id: string, oid: string } } | null> | null }, stackEntry: { position: number, stack: { number: number, size: number, baseRefName: string } | null } | null } | null> | null };

export type OpenPullRequestFieldsFragment = { id: string, number: number, title: string, isDraft: boolean, createdAt: string, baseRefName: string, headRefName: string, headRefOid: string, isCrossRepository: boolean, author:
    | { __typename: 'Bot', login: string }
    | { __typename: 'EnterpriseUserAccount', login: string }
    | { __typename: 'Mannequin', login: string }
    | { __typename: 'Organization', login: string }
    | { __typename: 'User', login: string }
   | null, baseRef: { target:
      | { __typename: 'Blob', oid: string }
      | { __typename: 'Commit', oid: string }
      | { __typename: 'Tag', oid: string }
      | { __typename: 'Tree', oid: string }
     | null, refUpdateRule: { pattern: string } | null } | null, headRef: { refUpdateRule: { pattern: string } | null } | null, commits: { totalCount: number, nodes: Array<{ commit: { id: string, oid: string } } | null> | null }, stackEntry: { position: number, stack: { number: number, size: number, baseRefName: string } | null } | null };

export type MergeCommitFieldsFragment = { oid: string, parents: { nodes: Array<{ oid: string } | null> | null } };

export type StackRecordQueryVariables = Exact<{
  owner: string;
  name: string;
  number: number;
  after: string | null | undefined;
}>;


export type StackRecordQuery = { rateLimit: { cost: number, limit: number, remaining: number, used: number, resetAt: string } | null, repository: { nameWithOwner: string, defaultBranchRef: { name: string } | null, pullRequest: { id: string, number: number, state: PullRequestState, isDraft: boolean, title: string, createdAt: string, mergedAt: string | null, closedAt: string | null, baseRefName: string, baseRefOid: string, headRefName: string, headRefOid: string, isCrossRepository: boolean, broughtBy: { nodes: Array<{ commit: { associatedPullRequests: { nodes: Array<{ id: string } | null> | null } | null } } | null> | null }, stackEntry: { position: number, stack: { baseRefName: string, number: number, entries: { pageInfo: { hasNextPage: boolean, endCursor: string | null }, nodes: Array<{ position: number, pullRequest: { id: string, number: number, state: PullRequestState, isDraft: boolean, title: string, createdAt: string, mergedAt: string | null, closedAt: string | null, baseRefName: string, baseRefOid: string, headRefName: string, headRefOid: string, isCrossRepository: boolean, author:
                  | { __typename: 'Bot', login: string }
                  | { __typename: 'EnterpriseUserAccount', login: string }
                  | { __typename: 'Mannequin', login: string }
                  | { __typename: 'Organization', login: string }
                  | { __typename: 'User', login: string }
                 | null, baseRef: { refUpdateRule: { pattern: string } | null } | null, mergeCommit: { oid: string, parents: { nodes: Array<{ oid: string } | null> | null } } | null, commits: { nodes: Array<{ commit: { oid: string, parents: { nodes: Array<{ oid: string } | null> | null } } } | null> | null }, moves: { nodes: Array<
                    | { __typename: 'AddedToMergeQueueEvent' }
                    | { __typename: 'AddedToProjectEvent' }
                    | { __typename: 'AddedToProjectV2Event' }
                    | { __typename: 'AddedToStackEvent' }
                    | { __typename: 'AssignedEvent' }
                    | { __typename: 'AutoMergeDisabledEvent' }
                    | { __typename: 'AutoMergeEnabledEvent' }
                    | { __typename: 'AutoRebaseEnabledEvent' }
                    | { __typename: 'AutoSquashEnabledEvent' }
                    | { __typename: 'AutomaticBaseChangeFailedEvent' }
                    | { __typename: 'AutomaticBaseChangeSucceededEvent', createdAt: string, oldBase: string, newBase: string }
                    | { __typename: 'BaseRefChangedEvent', createdAt: string, previousRefName: string, currentRefName: string }
                    | { __typename: 'BaseRefDeletedEvent' }
                    | { __typename: 'BaseRefForcePushedEvent' }
                    | { __typename: 'BlockedByAddedEvent' }
                    | { __typename: 'BlockedByRemovedEvent' }
                    | { __typename: 'BlockingAddedEvent' }
                    | { __typename: 'BlockingRemovedEvent' }
                    | { __typename: 'ClosedEvent' }
                    | { __typename: 'CommentDeletedEvent' }
                    | { __typename: 'ConnectedEvent' }
                    | { __typename: 'ConvertToDraftEvent' }
                    | { __typename: 'ConvertedFromDraftEvent' }
                    | { __typename: 'ConvertedNoteToIssueEvent' }
                    | { __typename: 'ConvertedToDiscussionEvent' }
                    | { __typename: 'CrossReferencedEvent' }
                    | { __typename: 'DemilestonedEvent' }
                    | { __typename: 'DeployedEvent' }
                    | { __typename: 'DeploymentEnvironmentChangedEvent' }
                    | { __typename: 'DisconnectedEvent' }
                    | { __typename: 'HeadRefDeletedEvent', createdAt: string }
                    | { __typename: 'HeadRefForcePushedEvent' }
                    | { __typename: 'HeadRefRestoredEvent' }
                    | { __typename: 'IssueComment' }
                    | { __typename: 'IssueCommentPinnedEvent' }
                    | { __typename: 'IssueCommentUnpinnedEvent' }
                    | { __typename: 'IssueFieldAddedEvent' }
                    | { __typename: 'IssueFieldChangedEvent' }
                    | { __typename: 'IssueFieldRemovedEvent' }
                    | { __typename: 'IssueTypeAddedEvent' }
                    | { __typename: 'IssueTypeChangedEvent' }
                    | { __typename: 'IssueTypeRemovedEvent' }
                    | { __typename: 'LabeledEvent' }
                    | { __typename: 'LockedEvent' }
                    | { __typename: 'MarkedAsDuplicateEvent' }
                    | { __typename: 'MentionedEvent' }
                    | { __typename: 'MergedEvent' }
                    | { __typename: 'MilestonedEvent' }
                    | { __typename: 'MovedColumnsInProjectEvent' }
                    | { __typename: 'ParentIssueAddedEvent' }
                    | { __typename: 'ParentIssueRemovedEvent' }
                    | { __typename: 'PinnedEvent' }
                    | { __typename: 'ProjectV2ItemStatusChangedEvent' }
                    | { __typename: 'PullRequestCommit' }
                    | { __typename: 'PullRequestCommitCommentThread' }
                    | { __typename: 'PullRequestReview' }
                    | { __typename: 'PullRequestReviewThread' }
                    | { __typename: 'PullRequestRevisionMarker' }
                    | { __typename: 'ReadyForReviewEvent' }
                    | { __typename: 'ReferencedEvent' }
                    | { __typename: 'RemovedFromMergeQueueEvent' }
                    | { __typename: 'RemovedFromProjectEvent' }
                    | { __typename: 'RemovedFromProjectV2Event' }
                    | { __typename: 'RemovedFromStackEvent' }
                    | { __typename: 'RenamedTitleEvent' }
                    | { __typename: 'ReopenedEvent' }
                    | { __typename: 'ReviewDismissedEvent' }
                    | { __typename: 'ReviewRequestRemovedEvent' }
                    | { __typename: 'ReviewRequestedEvent' }
                    | { __typename: 'SubIssueAddedEvent' }
                    | { __typename: 'SubIssueRemovedEvent' }
                    | { __typename: 'SubscribedEvent' }
                    | { __typename: 'TransferredEvent' }
                    | { __typename: 'UnassignedEvent' }
                    | { __typename: 'UnlabeledEvent' }
                    | { __typename: 'UnlockedEvent' }
                    | { __typename: 'UnmarkedAsDuplicateEvent' }
                    | { __typename: 'UnpinnedEvent' }
                    | { __typename: 'UnsubscribedEvent' }
                    | { __typename: 'UserBlockedEvent' }
                   | null> | null }, stackEntry: { position: number, stack: { number: number } | null } | null } | null } | null> | null } } | null } | null, author:
        | { __typename: 'Bot', login: string }
        | { __typename: 'EnterpriseUserAccount', login: string }
        | { __typename: 'Mannequin', login: string }
        | { __typename: 'Organization', login: string }
        | { __typename: 'User', login: string }
       | null, baseRef: { refUpdateRule: { pattern: string } | null } | null, mergeCommit: { oid: string, parents: { nodes: Array<{ oid: string } | null> | null } } | null, commits: { nodes: Array<{ commit: { oid: string, parents: { nodes: Array<{ oid: string } | null> | null } } } | null> | null }, moves: { nodes: Array<
          | { __typename: 'AddedToMergeQueueEvent' }
          | { __typename: 'AddedToProjectEvent' }
          | { __typename: 'AddedToProjectV2Event' }
          | { __typename: 'AddedToStackEvent' }
          | { __typename: 'AssignedEvent' }
          | { __typename: 'AutoMergeDisabledEvent' }
          | { __typename: 'AutoMergeEnabledEvent' }
          | { __typename: 'AutoRebaseEnabledEvent' }
          | { __typename: 'AutoSquashEnabledEvent' }
          | { __typename: 'AutomaticBaseChangeFailedEvent' }
          | { __typename: 'AutomaticBaseChangeSucceededEvent', createdAt: string, oldBase: string, newBase: string }
          | { __typename: 'BaseRefChangedEvent', createdAt: string, previousRefName: string, currentRefName: string }
          | { __typename: 'BaseRefDeletedEvent' }
          | { __typename: 'BaseRefForcePushedEvent' }
          | { __typename: 'BlockedByAddedEvent' }
          | { __typename: 'BlockedByRemovedEvent' }
          | { __typename: 'BlockingAddedEvent' }
          | { __typename: 'BlockingRemovedEvent' }
          | { __typename: 'ClosedEvent' }
          | { __typename: 'CommentDeletedEvent' }
          | { __typename: 'ConnectedEvent' }
          | { __typename: 'ConvertToDraftEvent' }
          | { __typename: 'ConvertedFromDraftEvent' }
          | { __typename: 'ConvertedNoteToIssueEvent' }
          | { __typename: 'ConvertedToDiscussionEvent' }
          | { __typename: 'CrossReferencedEvent' }
          | { __typename: 'DemilestonedEvent' }
          | { __typename: 'DeployedEvent' }
          | { __typename: 'DeploymentEnvironmentChangedEvent' }
          | { __typename: 'DisconnectedEvent' }
          | { __typename: 'HeadRefDeletedEvent', createdAt: string }
          | { __typename: 'HeadRefForcePushedEvent' }
          | { __typename: 'HeadRefRestoredEvent' }
          | { __typename: 'IssueComment' }
          | { __typename: 'IssueCommentPinnedEvent' }
          | { __typename: 'IssueCommentUnpinnedEvent' }
          | { __typename: 'IssueFieldAddedEvent' }
          | { __typename: 'IssueFieldChangedEvent' }
          | { __typename: 'IssueFieldRemovedEvent' }
          | { __typename: 'IssueTypeAddedEvent' }
          | { __typename: 'IssueTypeChangedEvent' }
          | { __typename: 'IssueTypeRemovedEvent' }
          | { __typename: 'LabeledEvent' }
          | { __typename: 'LockedEvent' }
          | { __typename: 'MarkedAsDuplicateEvent' }
          | { __typename: 'MentionedEvent' }
          | { __typename: 'MergedEvent' }
          | { __typename: 'MilestonedEvent' }
          | { __typename: 'MovedColumnsInProjectEvent' }
          | { __typename: 'ParentIssueAddedEvent' }
          | { __typename: 'ParentIssueRemovedEvent' }
          | { __typename: 'PinnedEvent' }
          | { __typename: 'ProjectV2ItemStatusChangedEvent' }
          | { __typename: 'PullRequestCommit' }
          | { __typename: 'PullRequestCommitCommentThread' }
          | { __typename: 'PullRequestReview' }
          | { __typename: 'PullRequestReviewThread' }
          | { __typename: 'PullRequestRevisionMarker' }
          | { __typename: 'ReadyForReviewEvent' }
          | { __typename: 'ReferencedEvent' }
          | { __typename: 'RemovedFromMergeQueueEvent' }
          | { __typename: 'RemovedFromProjectEvent' }
          | { __typename: 'RemovedFromProjectV2Event' }
          | { __typename: 'RemovedFromStackEvent' }
          | { __typename: 'RenamedTitleEvent' }
          | { __typename: 'ReopenedEvent' }
          | { __typename: 'ReviewDismissedEvent' }
          | { __typename: 'ReviewRequestRemovedEvent' }
          | { __typename: 'ReviewRequestedEvent' }
          | { __typename: 'SubIssueAddedEvent' }
          | { __typename: 'SubIssueRemovedEvent' }
          | { __typename: 'SubscribedEvent' }
          | { __typename: 'TransferredEvent' }
          | { __typename: 'UnassignedEvent' }
          | { __typename: 'UnlabeledEvent' }
          | { __typename: 'UnlockedEvent' }
          | { __typename: 'UnmarkedAsDuplicateEvent' }
          | { __typename: 'UnpinnedEvent' }
          | { __typename: 'UnsubscribedEvent' }
          | { __typename: 'UserBlockedEvent' }
         | null> | null } } | null } | null };

export type RecordedPullRequestFragment = { id: string, number: number, state: PullRequestState, isDraft: boolean, title: string, createdAt: string, mergedAt: string | null, closedAt: string | null, baseRefName: string, baseRefOid: string, headRefName: string, headRefOid: string, isCrossRepository: boolean, author:
    | { __typename: 'Bot', login: string }
    | { __typename: 'EnterpriseUserAccount', login: string }
    | { __typename: 'Mannequin', login: string }
    | { __typename: 'Organization', login: string }
    | { __typename: 'User', login: string }
   | null, baseRef: { refUpdateRule: { pattern: string } | null } | null, mergeCommit: { oid: string, parents: { nodes: Array<{ oid: string } | null> | null } } | null, commits: { nodes: Array<{ commit: { oid: string } } | null> | null }, moves: { nodes: Array<
      | { __typename: 'AddedToMergeQueueEvent' }
      | { __typename: 'AddedToProjectEvent' }
      | { __typename: 'AddedToProjectV2Event' }
      | { __typename: 'AddedToStackEvent' }
      | { __typename: 'AssignedEvent' }
      | { __typename: 'AutoMergeDisabledEvent' }
      | { __typename: 'AutoMergeEnabledEvent' }
      | { __typename: 'AutoRebaseEnabledEvent' }
      | { __typename: 'AutoSquashEnabledEvent' }
      | { __typename: 'AutomaticBaseChangeFailedEvent' }
      | { __typename: 'AutomaticBaseChangeSucceededEvent', createdAt: string, oldBase: string, newBase: string }
      | { __typename: 'BaseRefChangedEvent', createdAt: string, previousRefName: string, currentRefName: string }
      | { __typename: 'BaseRefDeletedEvent' }
      | { __typename: 'BaseRefForcePushedEvent' }
      | { __typename: 'BlockedByAddedEvent' }
      | { __typename: 'BlockedByRemovedEvent' }
      | { __typename: 'BlockingAddedEvent' }
      | { __typename: 'BlockingRemovedEvent' }
      | { __typename: 'ClosedEvent' }
      | { __typename: 'CommentDeletedEvent' }
      | { __typename: 'ConnectedEvent' }
      | { __typename: 'ConvertToDraftEvent' }
      | { __typename: 'ConvertedFromDraftEvent' }
      | { __typename: 'ConvertedNoteToIssueEvent' }
      | { __typename: 'ConvertedToDiscussionEvent' }
      | { __typename: 'CrossReferencedEvent' }
      | { __typename: 'DemilestonedEvent' }
      | { __typename: 'DeployedEvent' }
      | { __typename: 'DeploymentEnvironmentChangedEvent' }
      | { __typename: 'DisconnectedEvent' }
      | { __typename: 'HeadRefDeletedEvent', createdAt: string }
      | { __typename: 'HeadRefForcePushedEvent' }
      | { __typename: 'HeadRefRestoredEvent' }
      | { __typename: 'IssueComment' }
      | { __typename: 'IssueCommentPinnedEvent' }
      | { __typename: 'IssueCommentUnpinnedEvent' }
      | { __typename: 'IssueFieldAddedEvent' }
      | { __typename: 'IssueFieldChangedEvent' }
      | { __typename: 'IssueFieldRemovedEvent' }
      | { __typename: 'IssueTypeAddedEvent' }
      | { __typename: 'IssueTypeChangedEvent' }
      | { __typename: 'IssueTypeRemovedEvent' }
      | { __typename: 'LabeledEvent' }
      | { __typename: 'LockedEvent' }
      | { __typename: 'MarkedAsDuplicateEvent' }
      | { __typename: 'MentionedEvent' }
      | { __typename: 'MergedEvent' }
      | { __typename: 'MilestonedEvent' }
      | { __typename: 'MovedColumnsInProjectEvent' }
      | { __typename: 'ParentIssueAddedEvent' }
      | { __typename: 'ParentIssueRemovedEvent' }
      | { __typename: 'PinnedEvent' }
      | { __typename: 'ProjectV2ItemStatusChangedEvent' }
      | { __typename: 'PullRequestCommit' }
      | { __typename: 'PullRequestCommitCommentThread' }
      | { __typename: 'PullRequestReview' }
      | { __typename: 'PullRequestReviewThread' }
      | { __typename: 'PullRequestRevisionMarker' }
      | { __typename: 'ReadyForReviewEvent' }
      | { __typename: 'ReferencedEvent' }
      | { __typename: 'RemovedFromMergeQueueEvent' }
      | { __typename: 'RemovedFromProjectEvent' }
      | { __typename: 'RemovedFromProjectV2Event' }
      | { __typename: 'RemovedFromStackEvent' }
      | { __typename: 'RenamedTitleEvent' }
      | { __typename: 'ReopenedEvent' }
      | { __typename: 'ReviewDismissedEvent' }
      | { __typename: 'ReviewRequestRemovedEvent' }
      | { __typename: 'ReviewRequestedEvent' }
      | { __typename: 'SubIssueAddedEvent' }
      | { __typename: 'SubIssueRemovedEvent' }
      | { __typename: 'SubscribedEvent' }
      | { __typename: 'TransferredEvent' }
      | { __typename: 'UnassignedEvent' }
      | { __typename: 'UnlabeledEvent' }
      | { __typename: 'UnlockedEvent' }
      | { __typename: 'UnmarkedAsDuplicateEvent' }
      | { __typename: 'UnpinnedEvent' }
      | { __typename: 'UnsubscribedEvent' }
      | { __typename: 'UserBlockedEvent' }
     | null> | null }, stackEntry: { position: number, stack: { number: number } | null } | null };

export type RecordedParentsFragment = { commits: { nodes: Array<{ commit: { oid: string, parents: { nodes: Array<{ oid: string } | null> | null } } } | null> | null } };

export type StackRecordAboveQueryVariables = Exact<{
  owner: string;
  name: string;
  branch: string;
  onBranch: boolean;
  search: string;
  searched: boolean;
  first: number;
  after: string | null | undefined;
}>;


export type StackRecordAboveQuery = { rateLimit: { cost: number, limit: number, remaining: number, used: number, resetAt: string } | null, repository: { nameWithOwner: string, pullRequests?: { totalCount: number, nodes: Array<{ id: string, number: number, state: PullRequestState, isDraft: boolean, title: string, createdAt: string, mergedAt: string | null, closedAt: string | null, baseRefName: string, baseRefOid: string, headRefName: string, headRefOid: string, isCrossRepository: boolean, author:
          | { __typename: 'Bot', login: string }
          | { __typename: 'EnterpriseUserAccount', login: string }
          | { __typename: 'Mannequin', login: string }
          | { __typename: 'Organization', login: string }
          | { __typename: 'User', login: string }
         | null, baseRef: { refUpdateRule: { pattern: string } | null } | null, mergeCommit: { oid: string, parents: { nodes: Array<{ oid: string } | null> | null } } | null, commits: { nodes: Array<{ commit: { oid: string } } | null> | null }, moves: { nodes: Array<
            | { __typename: 'AddedToMergeQueueEvent' }
            | { __typename: 'AddedToProjectEvent' }
            | { __typename: 'AddedToProjectV2Event' }
            | { __typename: 'AddedToStackEvent' }
            | { __typename: 'AssignedEvent' }
            | { __typename: 'AutoMergeDisabledEvent' }
            | { __typename: 'AutoMergeEnabledEvent' }
            | { __typename: 'AutoRebaseEnabledEvent' }
            | { __typename: 'AutoSquashEnabledEvent' }
            | { __typename: 'AutomaticBaseChangeFailedEvent' }
            | { __typename: 'AutomaticBaseChangeSucceededEvent', createdAt: string, oldBase: string, newBase: string }
            | { __typename: 'BaseRefChangedEvent', createdAt: string, previousRefName: string, currentRefName: string }
            | { __typename: 'BaseRefDeletedEvent' }
            | { __typename: 'BaseRefForcePushedEvent' }
            | { __typename: 'BlockedByAddedEvent' }
            | { __typename: 'BlockedByRemovedEvent' }
            | { __typename: 'BlockingAddedEvent' }
            | { __typename: 'BlockingRemovedEvent' }
            | { __typename: 'ClosedEvent' }
            | { __typename: 'CommentDeletedEvent' }
            | { __typename: 'ConnectedEvent' }
            | { __typename: 'ConvertToDraftEvent' }
            | { __typename: 'ConvertedFromDraftEvent' }
            | { __typename: 'ConvertedNoteToIssueEvent' }
            | { __typename: 'ConvertedToDiscussionEvent' }
            | { __typename: 'CrossReferencedEvent' }
            | { __typename: 'DemilestonedEvent' }
            | { __typename: 'DeployedEvent' }
            | { __typename: 'DeploymentEnvironmentChangedEvent' }
            | { __typename: 'DisconnectedEvent' }
            | { __typename: 'HeadRefDeletedEvent', createdAt: string }
            | { __typename: 'HeadRefForcePushedEvent' }
            | { __typename: 'HeadRefRestoredEvent' }
            | { __typename: 'IssueComment' }
            | { __typename: 'IssueCommentPinnedEvent' }
            | { __typename: 'IssueCommentUnpinnedEvent' }
            | { __typename: 'IssueFieldAddedEvent' }
            | { __typename: 'IssueFieldChangedEvent' }
            | { __typename: 'IssueFieldRemovedEvent' }
            | { __typename: 'IssueTypeAddedEvent' }
            | { __typename: 'IssueTypeChangedEvent' }
            | { __typename: 'IssueTypeRemovedEvent' }
            | { __typename: 'LabeledEvent' }
            | { __typename: 'LockedEvent' }
            | { __typename: 'MarkedAsDuplicateEvent' }
            | { __typename: 'MentionedEvent' }
            | { __typename: 'MergedEvent' }
            | { __typename: 'MilestonedEvent' }
            | { __typename: 'MovedColumnsInProjectEvent' }
            | { __typename: 'ParentIssueAddedEvent' }
            | { __typename: 'ParentIssueRemovedEvent' }
            | { __typename: 'PinnedEvent' }
            | { __typename: 'ProjectV2ItemStatusChangedEvent' }
            | { __typename: 'PullRequestCommit' }
            | { __typename: 'PullRequestCommitCommentThread' }
            | { __typename: 'PullRequestReview' }
            | { __typename: 'PullRequestReviewThread' }
            | { __typename: 'PullRequestRevisionMarker' }
            | { __typename: 'ReadyForReviewEvent' }
            | { __typename: 'ReferencedEvent' }
            | { __typename: 'RemovedFromMergeQueueEvent' }
            | { __typename: 'RemovedFromProjectEvent' }
            | { __typename: 'RemovedFromProjectV2Event' }
            | { __typename: 'RemovedFromStackEvent' }
            | { __typename: 'RenamedTitleEvent' }
            | { __typename: 'ReopenedEvent' }
            | { __typename: 'ReviewDismissedEvent' }
            | { __typename: 'ReviewRequestRemovedEvent' }
            | { __typename: 'ReviewRequestedEvent' }
            | { __typename: 'SubIssueAddedEvent' }
            | { __typename: 'SubIssueRemovedEvent' }
            | { __typename: 'SubscribedEvent' }
            | { __typename: 'TransferredEvent' }
            | { __typename: 'UnassignedEvent' }
            | { __typename: 'UnlabeledEvent' }
            | { __typename: 'UnlockedEvent' }
            | { __typename: 'UnmarkedAsDuplicateEvent' }
            | { __typename: 'UnpinnedEvent' }
            | { __typename: 'UnsubscribedEvent' }
            | { __typename: 'UserBlockedEvent' }
           | null> | null }, stackEntry: { position: number, stack: { number: number } | null } | null } | null> | null } } | null, search?: { pageInfo: { hasNextPage: boolean, endCursor: string | null }, nodes: Array<
      | { __typename: 'App' }
      | { __typename: 'Discussion' }
      | { __typename: 'Issue' }
      | { __typename: 'MarketplaceListing' }
      | { __typename: 'Organization' }
      | { __typename: 'PullRequest', id: string, number: number, state: PullRequestState, isDraft: boolean, title: string, createdAt: string, mergedAt: string | null, closedAt: string | null, baseRefName: string, baseRefOid: string, headRefName: string, headRefOid: string, isCrossRepository: boolean, author:
          | { __typename: 'Bot', login: string }
          | { __typename: 'EnterpriseUserAccount', login: string }
          | { __typename: 'Mannequin', login: string }
          | { __typename: 'Organization', login: string }
          | { __typename: 'User', login: string }
         | null, baseRef: { refUpdateRule: { pattern: string } | null } | null, mergeCommit: { oid: string, parents: { nodes: Array<{ oid: string } | null> | null } } | null, commits: { nodes: Array<{ commit: { oid: string } } | null> | null }, moves: { nodes: Array<
            | { __typename: 'AddedToMergeQueueEvent' }
            | { __typename: 'AddedToProjectEvent' }
            | { __typename: 'AddedToProjectV2Event' }
            | { __typename: 'AddedToStackEvent' }
            | { __typename: 'AssignedEvent' }
            | { __typename: 'AutoMergeDisabledEvent' }
            | { __typename: 'AutoMergeEnabledEvent' }
            | { __typename: 'AutoRebaseEnabledEvent' }
            | { __typename: 'AutoSquashEnabledEvent' }
            | { __typename: 'AutomaticBaseChangeFailedEvent' }
            | { __typename: 'AutomaticBaseChangeSucceededEvent', createdAt: string, oldBase: string, newBase: string }
            | { __typename: 'BaseRefChangedEvent', createdAt: string, previousRefName: string, currentRefName: string }
            | { __typename: 'BaseRefDeletedEvent' }
            | { __typename: 'BaseRefForcePushedEvent' }
            | { __typename: 'BlockedByAddedEvent' }
            | { __typename: 'BlockedByRemovedEvent' }
            | { __typename: 'BlockingAddedEvent' }
            | { __typename: 'BlockingRemovedEvent' }
            | { __typename: 'ClosedEvent' }
            | { __typename: 'CommentDeletedEvent' }
            | { __typename: 'ConnectedEvent' }
            | { __typename: 'ConvertToDraftEvent' }
            | { __typename: 'ConvertedFromDraftEvent' }
            | { __typename: 'ConvertedNoteToIssueEvent' }
            | { __typename: 'ConvertedToDiscussionEvent' }
            | { __typename: 'CrossReferencedEvent' }
            | { __typename: 'DemilestonedEvent' }
            | { __typename: 'DeployedEvent' }
            | { __typename: 'DeploymentEnvironmentChangedEvent' }
            | { __typename: 'DisconnectedEvent' }
            | { __typename: 'HeadRefDeletedEvent', createdAt: string }
            | { __typename: 'HeadRefForcePushedEvent' }
            | { __typename: 'HeadRefRestoredEvent' }
            | { __typename: 'IssueComment' }
            | { __typename: 'IssueCommentPinnedEvent' }
            | { __typename: 'IssueCommentUnpinnedEvent' }
            | { __typename: 'IssueFieldAddedEvent' }
            | { __typename: 'IssueFieldChangedEvent' }
            | { __typename: 'IssueFieldRemovedEvent' }
            | { __typename: 'IssueTypeAddedEvent' }
            | { __typename: 'IssueTypeChangedEvent' }
            | { __typename: 'IssueTypeRemovedEvent' }
            | { __typename: 'LabeledEvent' }
            | { __typename: 'LockedEvent' }
            | { __typename: 'MarkedAsDuplicateEvent' }
            | { __typename: 'MentionedEvent' }
            | { __typename: 'MergedEvent' }
            | { __typename: 'MilestonedEvent' }
            | { __typename: 'MovedColumnsInProjectEvent' }
            | { __typename: 'ParentIssueAddedEvent' }
            | { __typename: 'ParentIssueRemovedEvent' }
            | { __typename: 'PinnedEvent' }
            | { __typename: 'ProjectV2ItemStatusChangedEvent' }
            | { __typename: 'PullRequestCommit' }
            | { __typename: 'PullRequestCommitCommentThread' }
            | { __typename: 'PullRequestReview' }
            | { __typename: 'PullRequestReviewThread' }
            | { __typename: 'PullRequestRevisionMarker' }
            | { __typename: 'ReadyForReviewEvent' }
            | { __typename: 'ReferencedEvent' }
            | { __typename: 'RemovedFromMergeQueueEvent' }
            | { __typename: 'RemovedFromProjectEvent' }
            | { __typename: 'RemovedFromProjectV2Event' }
            | { __typename: 'RemovedFromStackEvent' }
            | { __typename: 'RenamedTitleEvent' }
            | { __typename: 'ReopenedEvent' }
            | { __typename: 'ReviewDismissedEvent' }
            | { __typename: 'ReviewRequestRemovedEvent' }
            | { __typename: 'ReviewRequestedEvent' }
            | { __typename: 'SubIssueAddedEvent' }
            | { __typename: 'SubIssueRemovedEvent' }
            | { __typename: 'SubscribedEvent' }
            | { __typename: 'TransferredEvent' }
            | { __typename: 'UnassignedEvent' }
            | { __typename: 'UnlabeledEvent' }
            | { __typename: 'UnlockedEvent' }
            | { __typename: 'UnmarkedAsDuplicateEvent' }
            | { __typename: 'UnpinnedEvent' }
            | { __typename: 'UnsubscribedEvent' }
            | { __typename: 'UserBlockedEvent' }
           | null> | null }, stackEntry: { position: number, stack: { number: number } | null } | null }
      | { __typename: 'Repository' }
      | { __typename: 'User' }
     | null> | null } };

export type StackRecordBelowQueryVariables = Exact<{
  owner: string;
  name: string;
  b0: string;
  b1: string;
  b2: string;
  b3: string;
  b4: string;
  ids: Array<string> | string;
}>;


export type StackRecordBelowQuery = { rateLimit: { cost: number, limit: number, remaining: number, used: number, resetAt: string } | null, repository: { nameWithOwner: string, b0: { totalCount: number, nodes: Array<{ id: string, number: number, state: PullRequestState, isDraft: boolean, title: string, createdAt: string, mergedAt: string | null, closedAt: string | null, baseRefName: string, baseRefOid: string, headRefName: string, headRefOid: string, isCrossRepository: boolean, author:
          | { __typename: 'Bot', login: string }
          | { __typename: 'EnterpriseUserAccount', login: string }
          | { __typename: 'Mannequin', login: string }
          | { __typename: 'Organization', login: string }
          | { __typename: 'User', login: string }
         | null, baseRef: { refUpdateRule: { pattern: string } | null } | null, mergeCommit: { oid: string, parents: { nodes: Array<{ oid: string } | null> | null } } | null, commits: { nodes: Array<{ commit: { oid: string } } | null> | null }, moves: { nodes: Array<
            | { __typename: 'AddedToMergeQueueEvent' }
            | { __typename: 'AddedToProjectEvent' }
            | { __typename: 'AddedToProjectV2Event' }
            | { __typename: 'AddedToStackEvent' }
            | { __typename: 'AssignedEvent' }
            | { __typename: 'AutoMergeDisabledEvent' }
            | { __typename: 'AutoMergeEnabledEvent' }
            | { __typename: 'AutoRebaseEnabledEvent' }
            | { __typename: 'AutoSquashEnabledEvent' }
            | { __typename: 'AutomaticBaseChangeFailedEvent' }
            | { __typename: 'AutomaticBaseChangeSucceededEvent', createdAt: string, oldBase: string, newBase: string }
            | { __typename: 'BaseRefChangedEvent', createdAt: string, previousRefName: string, currentRefName: string }
            | { __typename: 'BaseRefDeletedEvent' }
            | { __typename: 'BaseRefForcePushedEvent' }
            | { __typename: 'BlockedByAddedEvent' }
            | { __typename: 'BlockedByRemovedEvent' }
            | { __typename: 'BlockingAddedEvent' }
            | { __typename: 'BlockingRemovedEvent' }
            | { __typename: 'ClosedEvent' }
            | { __typename: 'CommentDeletedEvent' }
            | { __typename: 'ConnectedEvent' }
            | { __typename: 'ConvertToDraftEvent' }
            | { __typename: 'ConvertedFromDraftEvent' }
            | { __typename: 'ConvertedNoteToIssueEvent' }
            | { __typename: 'ConvertedToDiscussionEvent' }
            | { __typename: 'CrossReferencedEvent' }
            | { __typename: 'DemilestonedEvent' }
            | { __typename: 'DeployedEvent' }
            | { __typename: 'DeploymentEnvironmentChangedEvent' }
            | { __typename: 'DisconnectedEvent' }
            | { __typename: 'HeadRefDeletedEvent', createdAt: string }
            | { __typename: 'HeadRefForcePushedEvent' }
            | { __typename: 'HeadRefRestoredEvent' }
            | { __typename: 'IssueComment' }
            | { __typename: 'IssueCommentPinnedEvent' }
            | { __typename: 'IssueCommentUnpinnedEvent' }
            | { __typename: 'IssueFieldAddedEvent' }
            | { __typename: 'IssueFieldChangedEvent' }
            | { __typename: 'IssueFieldRemovedEvent' }
            | { __typename: 'IssueTypeAddedEvent' }
            | { __typename: 'IssueTypeChangedEvent' }
            | { __typename: 'IssueTypeRemovedEvent' }
            | { __typename: 'LabeledEvent' }
            | { __typename: 'LockedEvent' }
            | { __typename: 'MarkedAsDuplicateEvent' }
            | { __typename: 'MentionedEvent' }
            | { __typename: 'MergedEvent' }
            | { __typename: 'MilestonedEvent' }
            | { __typename: 'MovedColumnsInProjectEvent' }
            | { __typename: 'ParentIssueAddedEvent' }
            | { __typename: 'ParentIssueRemovedEvent' }
            | { __typename: 'PinnedEvent' }
            | { __typename: 'ProjectV2ItemStatusChangedEvent' }
            | { __typename: 'PullRequestCommit' }
            | { __typename: 'PullRequestCommitCommentThread' }
            | { __typename: 'PullRequestReview' }
            | { __typename: 'PullRequestReviewThread' }
            | { __typename: 'PullRequestRevisionMarker' }
            | { __typename: 'ReadyForReviewEvent' }
            | { __typename: 'ReferencedEvent' }
            | { __typename: 'RemovedFromMergeQueueEvent' }
            | { __typename: 'RemovedFromProjectEvent' }
            | { __typename: 'RemovedFromProjectV2Event' }
            | { __typename: 'RemovedFromStackEvent' }
            | { __typename: 'RenamedTitleEvent' }
            | { __typename: 'ReopenedEvent' }
            | { __typename: 'ReviewDismissedEvent' }
            | { __typename: 'ReviewRequestRemovedEvent' }
            | { __typename: 'ReviewRequestedEvent' }
            | { __typename: 'SubIssueAddedEvent' }
            | { __typename: 'SubIssueRemovedEvent' }
            | { __typename: 'SubscribedEvent' }
            | { __typename: 'TransferredEvent' }
            | { __typename: 'UnassignedEvent' }
            | { __typename: 'UnlabeledEvent' }
            | { __typename: 'UnlockedEvent' }
            | { __typename: 'UnmarkedAsDuplicateEvent' }
            | { __typename: 'UnpinnedEvent' }
            | { __typename: 'UnsubscribedEvent' }
            | { __typename: 'UserBlockedEvent' }
           | null> | null }, stackEntry: { position: number, stack: { number: number } | null } | null } | null> | null }, b1: { totalCount: number, nodes: Array<{ id: string, number: number, state: PullRequestState, isDraft: boolean, title: string, createdAt: string, mergedAt: string | null, closedAt: string | null, baseRefName: string, baseRefOid: string, headRefName: string, headRefOid: string, isCrossRepository: boolean, author:
          | { __typename: 'Bot', login: string }
          | { __typename: 'EnterpriseUserAccount', login: string }
          | { __typename: 'Mannequin', login: string }
          | { __typename: 'Organization', login: string }
          | { __typename: 'User', login: string }
         | null, baseRef: { refUpdateRule: { pattern: string } | null } | null, mergeCommit: { oid: string, parents: { nodes: Array<{ oid: string } | null> | null } } | null, commits: { nodes: Array<{ commit: { oid: string } } | null> | null }, moves: { nodes: Array<
            | { __typename: 'AddedToMergeQueueEvent' }
            | { __typename: 'AddedToProjectEvent' }
            | { __typename: 'AddedToProjectV2Event' }
            | { __typename: 'AddedToStackEvent' }
            | { __typename: 'AssignedEvent' }
            | { __typename: 'AutoMergeDisabledEvent' }
            | { __typename: 'AutoMergeEnabledEvent' }
            | { __typename: 'AutoRebaseEnabledEvent' }
            | { __typename: 'AutoSquashEnabledEvent' }
            | { __typename: 'AutomaticBaseChangeFailedEvent' }
            | { __typename: 'AutomaticBaseChangeSucceededEvent', createdAt: string, oldBase: string, newBase: string }
            | { __typename: 'BaseRefChangedEvent', createdAt: string, previousRefName: string, currentRefName: string }
            | { __typename: 'BaseRefDeletedEvent' }
            | { __typename: 'BaseRefForcePushedEvent' }
            | { __typename: 'BlockedByAddedEvent' }
            | { __typename: 'BlockedByRemovedEvent' }
            | { __typename: 'BlockingAddedEvent' }
            | { __typename: 'BlockingRemovedEvent' }
            | { __typename: 'ClosedEvent' }
            | { __typename: 'CommentDeletedEvent' }
            | { __typename: 'ConnectedEvent' }
            | { __typename: 'ConvertToDraftEvent' }
            | { __typename: 'ConvertedFromDraftEvent' }
            | { __typename: 'ConvertedNoteToIssueEvent' }
            | { __typename: 'ConvertedToDiscussionEvent' }
            | { __typename: 'CrossReferencedEvent' }
            | { __typename: 'DemilestonedEvent' }
            | { __typename: 'DeployedEvent' }
            | { __typename: 'DeploymentEnvironmentChangedEvent' }
            | { __typename: 'DisconnectedEvent' }
            | { __typename: 'HeadRefDeletedEvent', createdAt: string }
            | { __typename: 'HeadRefForcePushedEvent' }
            | { __typename: 'HeadRefRestoredEvent' }
            | { __typename: 'IssueComment' }
            | { __typename: 'IssueCommentPinnedEvent' }
            | { __typename: 'IssueCommentUnpinnedEvent' }
            | { __typename: 'IssueFieldAddedEvent' }
            | { __typename: 'IssueFieldChangedEvent' }
            | { __typename: 'IssueFieldRemovedEvent' }
            | { __typename: 'IssueTypeAddedEvent' }
            | { __typename: 'IssueTypeChangedEvent' }
            | { __typename: 'IssueTypeRemovedEvent' }
            | { __typename: 'LabeledEvent' }
            | { __typename: 'LockedEvent' }
            | { __typename: 'MarkedAsDuplicateEvent' }
            | { __typename: 'MentionedEvent' }
            | { __typename: 'MergedEvent' }
            | { __typename: 'MilestonedEvent' }
            | { __typename: 'MovedColumnsInProjectEvent' }
            | { __typename: 'ParentIssueAddedEvent' }
            | { __typename: 'ParentIssueRemovedEvent' }
            | { __typename: 'PinnedEvent' }
            | { __typename: 'ProjectV2ItemStatusChangedEvent' }
            | { __typename: 'PullRequestCommit' }
            | { __typename: 'PullRequestCommitCommentThread' }
            | { __typename: 'PullRequestReview' }
            | { __typename: 'PullRequestReviewThread' }
            | { __typename: 'PullRequestRevisionMarker' }
            | { __typename: 'ReadyForReviewEvent' }
            | { __typename: 'ReferencedEvent' }
            | { __typename: 'RemovedFromMergeQueueEvent' }
            | { __typename: 'RemovedFromProjectEvent' }
            | { __typename: 'RemovedFromProjectV2Event' }
            | { __typename: 'RemovedFromStackEvent' }
            | { __typename: 'RenamedTitleEvent' }
            | { __typename: 'ReopenedEvent' }
            | { __typename: 'ReviewDismissedEvent' }
            | { __typename: 'ReviewRequestRemovedEvent' }
            | { __typename: 'ReviewRequestedEvent' }
            | { __typename: 'SubIssueAddedEvent' }
            | { __typename: 'SubIssueRemovedEvent' }
            | { __typename: 'SubscribedEvent' }
            | { __typename: 'TransferredEvent' }
            | { __typename: 'UnassignedEvent' }
            | { __typename: 'UnlabeledEvent' }
            | { __typename: 'UnlockedEvent' }
            | { __typename: 'UnmarkedAsDuplicateEvent' }
            | { __typename: 'UnpinnedEvent' }
            | { __typename: 'UnsubscribedEvent' }
            | { __typename: 'UserBlockedEvent' }
           | null> | null }, stackEntry: { position: number, stack: { number: number } | null } | null } | null> | null }, b2: { totalCount: number, nodes: Array<{ id: string, number: number, state: PullRequestState, isDraft: boolean, title: string, createdAt: string, mergedAt: string | null, closedAt: string | null, baseRefName: string, baseRefOid: string, headRefName: string, headRefOid: string, isCrossRepository: boolean, author:
          | { __typename: 'Bot', login: string }
          | { __typename: 'EnterpriseUserAccount', login: string }
          | { __typename: 'Mannequin', login: string }
          | { __typename: 'Organization', login: string }
          | { __typename: 'User', login: string }
         | null, baseRef: { refUpdateRule: { pattern: string } | null } | null, mergeCommit: { oid: string, parents: { nodes: Array<{ oid: string } | null> | null } } | null, commits: { nodes: Array<{ commit: { oid: string } } | null> | null }, moves: { nodes: Array<
            | { __typename: 'AddedToMergeQueueEvent' }
            | { __typename: 'AddedToProjectEvent' }
            | { __typename: 'AddedToProjectV2Event' }
            | { __typename: 'AddedToStackEvent' }
            | { __typename: 'AssignedEvent' }
            | { __typename: 'AutoMergeDisabledEvent' }
            | { __typename: 'AutoMergeEnabledEvent' }
            | { __typename: 'AutoRebaseEnabledEvent' }
            | { __typename: 'AutoSquashEnabledEvent' }
            | { __typename: 'AutomaticBaseChangeFailedEvent' }
            | { __typename: 'AutomaticBaseChangeSucceededEvent', createdAt: string, oldBase: string, newBase: string }
            | { __typename: 'BaseRefChangedEvent', createdAt: string, previousRefName: string, currentRefName: string }
            | { __typename: 'BaseRefDeletedEvent' }
            | { __typename: 'BaseRefForcePushedEvent' }
            | { __typename: 'BlockedByAddedEvent' }
            | { __typename: 'BlockedByRemovedEvent' }
            | { __typename: 'BlockingAddedEvent' }
            | { __typename: 'BlockingRemovedEvent' }
            | { __typename: 'ClosedEvent' }
            | { __typename: 'CommentDeletedEvent' }
            | { __typename: 'ConnectedEvent' }
            | { __typename: 'ConvertToDraftEvent' }
            | { __typename: 'ConvertedFromDraftEvent' }
            | { __typename: 'ConvertedNoteToIssueEvent' }
            | { __typename: 'ConvertedToDiscussionEvent' }
            | { __typename: 'CrossReferencedEvent' }
            | { __typename: 'DemilestonedEvent' }
            | { __typename: 'DeployedEvent' }
            | { __typename: 'DeploymentEnvironmentChangedEvent' }
            | { __typename: 'DisconnectedEvent' }
            | { __typename: 'HeadRefDeletedEvent', createdAt: string }
            | { __typename: 'HeadRefForcePushedEvent' }
            | { __typename: 'HeadRefRestoredEvent' }
            | { __typename: 'IssueComment' }
            | { __typename: 'IssueCommentPinnedEvent' }
            | { __typename: 'IssueCommentUnpinnedEvent' }
            | { __typename: 'IssueFieldAddedEvent' }
            | { __typename: 'IssueFieldChangedEvent' }
            | { __typename: 'IssueFieldRemovedEvent' }
            | { __typename: 'IssueTypeAddedEvent' }
            | { __typename: 'IssueTypeChangedEvent' }
            | { __typename: 'IssueTypeRemovedEvent' }
            | { __typename: 'LabeledEvent' }
            | { __typename: 'LockedEvent' }
            | { __typename: 'MarkedAsDuplicateEvent' }
            | { __typename: 'MentionedEvent' }
            | { __typename: 'MergedEvent' }
            | { __typename: 'MilestonedEvent' }
            | { __typename: 'MovedColumnsInProjectEvent' }
            | { __typename: 'ParentIssueAddedEvent' }
            | { __typename: 'ParentIssueRemovedEvent' }
            | { __typename: 'PinnedEvent' }
            | { __typename: 'ProjectV2ItemStatusChangedEvent' }
            | { __typename: 'PullRequestCommit' }
            | { __typename: 'PullRequestCommitCommentThread' }
            | { __typename: 'PullRequestReview' }
            | { __typename: 'PullRequestReviewThread' }
            | { __typename: 'PullRequestRevisionMarker' }
            | { __typename: 'ReadyForReviewEvent' }
            | { __typename: 'ReferencedEvent' }
            | { __typename: 'RemovedFromMergeQueueEvent' }
            | { __typename: 'RemovedFromProjectEvent' }
            | { __typename: 'RemovedFromProjectV2Event' }
            | { __typename: 'RemovedFromStackEvent' }
            | { __typename: 'RenamedTitleEvent' }
            | { __typename: 'ReopenedEvent' }
            | { __typename: 'ReviewDismissedEvent' }
            | { __typename: 'ReviewRequestRemovedEvent' }
            | { __typename: 'ReviewRequestedEvent' }
            | { __typename: 'SubIssueAddedEvent' }
            | { __typename: 'SubIssueRemovedEvent' }
            | { __typename: 'SubscribedEvent' }
            | { __typename: 'TransferredEvent' }
            | { __typename: 'UnassignedEvent' }
            | { __typename: 'UnlabeledEvent' }
            | { __typename: 'UnlockedEvent' }
            | { __typename: 'UnmarkedAsDuplicateEvent' }
            | { __typename: 'UnpinnedEvent' }
            | { __typename: 'UnsubscribedEvent' }
            | { __typename: 'UserBlockedEvent' }
           | null> | null }, stackEntry: { position: number, stack: { number: number } | null } | null } | null> | null }, b3: { totalCount: number, nodes: Array<{ id: string, number: number, state: PullRequestState, isDraft: boolean, title: string, createdAt: string, mergedAt: string | null, closedAt: string | null, baseRefName: string, baseRefOid: string, headRefName: string, headRefOid: string, isCrossRepository: boolean, author:
          | { __typename: 'Bot', login: string }
          | { __typename: 'EnterpriseUserAccount', login: string }
          | { __typename: 'Mannequin', login: string }
          | { __typename: 'Organization', login: string }
          | { __typename: 'User', login: string }
         | null, baseRef: { refUpdateRule: { pattern: string } | null } | null, mergeCommit: { oid: string, parents: { nodes: Array<{ oid: string } | null> | null } } | null, commits: { nodes: Array<{ commit: { oid: string } } | null> | null }, moves: { nodes: Array<
            | { __typename: 'AddedToMergeQueueEvent' }
            | { __typename: 'AddedToProjectEvent' }
            | { __typename: 'AddedToProjectV2Event' }
            | { __typename: 'AddedToStackEvent' }
            | { __typename: 'AssignedEvent' }
            | { __typename: 'AutoMergeDisabledEvent' }
            | { __typename: 'AutoMergeEnabledEvent' }
            | { __typename: 'AutoRebaseEnabledEvent' }
            | { __typename: 'AutoSquashEnabledEvent' }
            | { __typename: 'AutomaticBaseChangeFailedEvent' }
            | { __typename: 'AutomaticBaseChangeSucceededEvent', createdAt: string, oldBase: string, newBase: string }
            | { __typename: 'BaseRefChangedEvent', createdAt: string, previousRefName: string, currentRefName: string }
            | { __typename: 'BaseRefDeletedEvent' }
            | { __typename: 'BaseRefForcePushedEvent' }
            | { __typename: 'BlockedByAddedEvent' }
            | { __typename: 'BlockedByRemovedEvent' }
            | { __typename: 'BlockingAddedEvent' }
            | { __typename: 'BlockingRemovedEvent' }
            | { __typename: 'ClosedEvent' }
            | { __typename: 'CommentDeletedEvent' }
            | { __typename: 'ConnectedEvent' }
            | { __typename: 'ConvertToDraftEvent' }
            | { __typename: 'ConvertedFromDraftEvent' }
            | { __typename: 'ConvertedNoteToIssueEvent' }
            | { __typename: 'ConvertedToDiscussionEvent' }
            | { __typename: 'CrossReferencedEvent' }
            | { __typename: 'DemilestonedEvent' }
            | { __typename: 'DeployedEvent' }
            | { __typename: 'DeploymentEnvironmentChangedEvent' }
            | { __typename: 'DisconnectedEvent' }
            | { __typename: 'HeadRefDeletedEvent', createdAt: string }
            | { __typename: 'HeadRefForcePushedEvent' }
            | { __typename: 'HeadRefRestoredEvent' }
            | { __typename: 'IssueComment' }
            | { __typename: 'IssueCommentPinnedEvent' }
            | { __typename: 'IssueCommentUnpinnedEvent' }
            | { __typename: 'IssueFieldAddedEvent' }
            | { __typename: 'IssueFieldChangedEvent' }
            | { __typename: 'IssueFieldRemovedEvent' }
            | { __typename: 'IssueTypeAddedEvent' }
            | { __typename: 'IssueTypeChangedEvent' }
            | { __typename: 'IssueTypeRemovedEvent' }
            | { __typename: 'LabeledEvent' }
            | { __typename: 'LockedEvent' }
            | { __typename: 'MarkedAsDuplicateEvent' }
            | { __typename: 'MentionedEvent' }
            | { __typename: 'MergedEvent' }
            | { __typename: 'MilestonedEvent' }
            | { __typename: 'MovedColumnsInProjectEvent' }
            | { __typename: 'ParentIssueAddedEvent' }
            | { __typename: 'ParentIssueRemovedEvent' }
            | { __typename: 'PinnedEvent' }
            | { __typename: 'ProjectV2ItemStatusChangedEvent' }
            | { __typename: 'PullRequestCommit' }
            | { __typename: 'PullRequestCommitCommentThread' }
            | { __typename: 'PullRequestReview' }
            | { __typename: 'PullRequestReviewThread' }
            | { __typename: 'PullRequestRevisionMarker' }
            | { __typename: 'ReadyForReviewEvent' }
            | { __typename: 'ReferencedEvent' }
            | { __typename: 'RemovedFromMergeQueueEvent' }
            | { __typename: 'RemovedFromProjectEvent' }
            | { __typename: 'RemovedFromProjectV2Event' }
            | { __typename: 'RemovedFromStackEvent' }
            | { __typename: 'RenamedTitleEvent' }
            | { __typename: 'ReopenedEvent' }
            | { __typename: 'ReviewDismissedEvent' }
            | { __typename: 'ReviewRequestRemovedEvent' }
            | { __typename: 'ReviewRequestedEvent' }
            | { __typename: 'SubIssueAddedEvent' }
            | { __typename: 'SubIssueRemovedEvent' }
            | { __typename: 'SubscribedEvent' }
            | { __typename: 'TransferredEvent' }
            | { __typename: 'UnassignedEvent' }
            | { __typename: 'UnlabeledEvent' }
            | { __typename: 'UnlockedEvent' }
            | { __typename: 'UnmarkedAsDuplicateEvent' }
            | { __typename: 'UnpinnedEvent' }
            | { __typename: 'UnsubscribedEvent' }
            | { __typename: 'UserBlockedEvent' }
           | null> | null }, stackEntry: { position: number, stack: { number: number } | null } | null } | null> | null }, b4: { totalCount: number, nodes: Array<{ id: string, number: number, state: PullRequestState, isDraft: boolean, title: string, createdAt: string, mergedAt: string | null, closedAt: string | null, baseRefName: string, baseRefOid: string, headRefName: string, headRefOid: string, isCrossRepository: boolean, author:
          | { __typename: 'Bot', login: string }
          | { __typename: 'EnterpriseUserAccount', login: string }
          | { __typename: 'Mannequin', login: string }
          | { __typename: 'Organization', login: string }
          | { __typename: 'User', login: string }
         | null, baseRef: { refUpdateRule: { pattern: string } | null } | null, mergeCommit: { oid: string, parents: { nodes: Array<{ oid: string } | null> | null } } | null, commits: { nodes: Array<{ commit: { oid: string } } | null> | null }, moves: { nodes: Array<
            | { __typename: 'AddedToMergeQueueEvent' }
            | { __typename: 'AddedToProjectEvent' }
            | { __typename: 'AddedToProjectV2Event' }
            | { __typename: 'AddedToStackEvent' }
            | { __typename: 'AssignedEvent' }
            | { __typename: 'AutoMergeDisabledEvent' }
            | { __typename: 'AutoMergeEnabledEvent' }
            | { __typename: 'AutoRebaseEnabledEvent' }
            | { __typename: 'AutoSquashEnabledEvent' }
            | { __typename: 'AutomaticBaseChangeFailedEvent' }
            | { __typename: 'AutomaticBaseChangeSucceededEvent', createdAt: string, oldBase: string, newBase: string }
            | { __typename: 'BaseRefChangedEvent', createdAt: string, previousRefName: string, currentRefName: string }
            | { __typename: 'BaseRefDeletedEvent' }
            | { __typename: 'BaseRefForcePushedEvent' }
            | { __typename: 'BlockedByAddedEvent' }
            | { __typename: 'BlockedByRemovedEvent' }
            | { __typename: 'BlockingAddedEvent' }
            | { __typename: 'BlockingRemovedEvent' }
            | { __typename: 'ClosedEvent' }
            | { __typename: 'CommentDeletedEvent' }
            | { __typename: 'ConnectedEvent' }
            | { __typename: 'ConvertToDraftEvent' }
            | { __typename: 'ConvertedFromDraftEvent' }
            | { __typename: 'ConvertedNoteToIssueEvent' }
            | { __typename: 'ConvertedToDiscussionEvent' }
            | { __typename: 'CrossReferencedEvent' }
            | { __typename: 'DemilestonedEvent' }
            | { __typename: 'DeployedEvent' }
            | { __typename: 'DeploymentEnvironmentChangedEvent' }
            | { __typename: 'DisconnectedEvent' }
            | { __typename: 'HeadRefDeletedEvent', createdAt: string }
            | { __typename: 'HeadRefForcePushedEvent' }
            | { __typename: 'HeadRefRestoredEvent' }
            | { __typename: 'IssueComment' }
            | { __typename: 'IssueCommentPinnedEvent' }
            | { __typename: 'IssueCommentUnpinnedEvent' }
            | { __typename: 'IssueFieldAddedEvent' }
            | { __typename: 'IssueFieldChangedEvent' }
            | { __typename: 'IssueFieldRemovedEvent' }
            | { __typename: 'IssueTypeAddedEvent' }
            | { __typename: 'IssueTypeChangedEvent' }
            | { __typename: 'IssueTypeRemovedEvent' }
            | { __typename: 'LabeledEvent' }
            | { __typename: 'LockedEvent' }
            | { __typename: 'MarkedAsDuplicateEvent' }
            | { __typename: 'MentionedEvent' }
            | { __typename: 'MergedEvent' }
            | { __typename: 'MilestonedEvent' }
            | { __typename: 'MovedColumnsInProjectEvent' }
            | { __typename: 'ParentIssueAddedEvent' }
            | { __typename: 'ParentIssueRemovedEvent' }
            | { __typename: 'PinnedEvent' }
            | { __typename: 'ProjectV2ItemStatusChangedEvent' }
            | { __typename: 'PullRequestCommit' }
            | { __typename: 'PullRequestCommitCommentThread' }
            | { __typename: 'PullRequestReview' }
            | { __typename: 'PullRequestReviewThread' }
            | { __typename: 'PullRequestRevisionMarker' }
            | { __typename: 'ReadyForReviewEvent' }
            | { __typename: 'ReferencedEvent' }
            | { __typename: 'RemovedFromMergeQueueEvent' }
            | { __typename: 'RemovedFromProjectEvent' }
            | { __typename: 'RemovedFromProjectV2Event' }
            | { __typename: 'RemovedFromStackEvent' }
            | { __typename: 'RenamedTitleEvent' }
            | { __typename: 'ReopenedEvent' }
            | { __typename: 'ReviewDismissedEvent' }
            | { __typename: 'ReviewRequestRemovedEvent' }
            | { __typename: 'ReviewRequestedEvent' }
            | { __typename: 'SubIssueAddedEvent' }
            | { __typename: 'SubIssueRemovedEvent' }
            | { __typename: 'SubscribedEvent' }
            | { __typename: 'TransferredEvent' }
            | { __typename: 'UnassignedEvent' }
            | { __typename: 'UnlabeledEvent' }
            | { __typename: 'UnlockedEvent' }
            | { __typename: 'UnmarkedAsDuplicateEvent' }
            | { __typename: 'UnpinnedEvent' }
            | { __typename: 'UnsubscribedEvent' }
            | { __typename: 'UserBlockedEvent' }
           | null> | null }, stackEntry: { position: number, stack: { number: number } | null } | null } | null> | null } } | null, nodes: Array<
    | { __typename: 'AddedToMergeQueueEvent' }
    | { __typename: 'AddedToProjectEvent' }
    | { __typename: 'AddedToProjectV2Event' }
    | { __typename: 'AddedToStackEvent' }
    | { __typename: 'App' }
    | { __typename: 'AssignedEvent' }
    | { __typename: 'AutoMergeDisabledEvent' }
    | { __typename: 'AutoMergeEnabledEvent' }
    | { __typename: 'AutoRebaseEnabledEvent' }
    | { __typename: 'AutoSquashEnabledEvent' }
    | { __typename: 'AutomaticBaseChangeFailedEvent' }
    | { __typename: 'AutomaticBaseChangeSucceededEvent' }
    | { __typename: 'BaseRefChangedEvent' }
    | { __typename: 'BaseRefDeletedEvent' }
    | { __typename: 'BaseRefForcePushedEvent' }
    | { __typename: 'Blob' }
    | { __typename: 'BlockedByAddedEvent' }
    | { __typename: 'BlockedByRemovedEvent' }
    | { __typename: 'BlockingAddedEvent' }
    | { __typename: 'BlockingRemovedEvent' }
    | { __typename: 'Bot' }
    | { __typename: 'BranchProtectionRule' }
    | { __typename: 'BypassForcePushAllowance' }
    | { __typename: 'BypassPullRequestAllowance' }
    | { __typename: 'CWE' }
    | { __typename: 'CheckRun' }
    | { __typename: 'CheckSuite' }
    | { __typename: 'ClosedEvent' }
    | { __typename: 'CodeOfConduct' }
    | { __typename: 'CommentDeletedEvent' }
    | { __typename: 'Commit' }
    | { __typename: 'CommitComment' }
    | { __typename: 'CommitCommentThread' }
    | { __typename: 'Comparison' }
    | { __typename: 'ConnectedEvent' }
    | { __typename: 'ConvertToDraftEvent' }
    | { __typename: 'ConvertedFromDraftEvent' }
    | { __typename: 'ConvertedNoteToIssueEvent' }
    | { __typename: 'ConvertedToDiscussionEvent' }
    | { __typename: 'CrossReferencedEvent' }
    | { __typename: 'DemilestonedEvent' }
    | { __typename: 'DependencyGraphManifest' }
    | { __typename: 'DeployKey' }
    | { __typename: 'DeployedEvent' }
    | { __typename: 'Deployment' }
    | { __typename: 'DeploymentEnvironmentChangedEvent' }
    | { __typename: 'DeploymentReview' }
    | { __typename: 'DeploymentStatus' }
    | { __typename: 'DisconnectedEvent' }
    | { __typename: 'Discussion' }
    | { __typename: 'DiscussionCategory' }
    | { __typename: 'DiscussionComment' }
    | { __typename: 'DiscussionPoll' }
    | { __typename: 'DiscussionPollOption' }
    | { __typename: 'DraftIssue' }
    | { __typename: 'Enterprise' }
    | { __typename: 'EnterpriseAdministratorInvitation' }
    | { __typename: 'EnterpriseIdentityProvider' }
    | { __typename: 'EnterpriseMemberInvitation' }
    | { __typename: 'EnterpriseRepositoryInfo' }
    | { __typename: 'EnterpriseServerInstallation' }
    | { __typename: 'EnterpriseServerUserAccount' }
    | { __typename: 'EnterpriseServerUserAccountEmail' }
    | { __typename: 'EnterpriseServerUserAccountsUpload' }
    | { __typename: 'EnterpriseTeam' }
    | { __typename: 'EnterpriseUserAccount' }
    | { __typename: 'Environment' }
    | { __typename: 'ExternalIdentity' }
    | { __typename: 'Gist' }
    | { __typename: 'GistComment' }
    | { __typename: 'HeadRefDeletedEvent' }
    | { __typename: 'HeadRefForcePushedEvent' }
    | { __typename: 'HeadRefRestoredEvent' }
    | { __typename: 'IpAllowListEntry' }
    | { __typename: 'Issue' }
    | { __typename: 'IssueComment' }
    | { __typename: 'IssueCommentPinnedEvent' }
    | { __typename: 'IssueCommentUnpinnedEvent' }
    | { __typename: 'IssueFieldAddedEvent' }
    | { __typename: 'IssueFieldChangedEvent' }
    | { __typename: 'IssueFieldDate' }
    | { __typename: 'IssueFieldDateValue' }
    | { __typename: 'IssueFieldMultiSelect' }
    | { __typename: 'IssueFieldMultiSelectValue' }
    | { __typename: 'IssueFieldNumber' }
    | { __typename: 'IssueFieldNumberValue' }
    | { __typename: 'IssueFieldRemovedEvent' }
    | { __typename: 'IssueFieldSingleSelect' }
    | { __typename: 'IssueFieldSingleSelectOption' }
    | { __typename: 'IssueFieldSingleSelectValue' }
    | { __typename: 'IssueFieldText' }
    | { __typename: 'IssueFieldTextValue' }
    | { __typename: 'IssueType' }
    | { __typename: 'IssueTypeAddedEvent' }
    | { __typename: 'IssueTypeChangedEvent' }
    | { __typename: 'IssueTypeRemovedEvent' }
    | { __typename: 'Label' }
    | { __typename: 'LabeledEvent' }
    | { __typename: 'Language' }
    | { __typename: 'License' }
    | { __typename: 'LinkedBranch' }
    | { __typename: 'LockedEvent' }
    | { __typename: 'Mannequin' }
    | { __typename: 'MarkedAsDuplicateEvent' }
    | { __typename: 'MarketplaceCategory' }
    | { __typename: 'MarketplaceListing' }
    | { __typename: 'MemberFeatureRequestNotification' }
    | { __typename: 'MembersCanDeleteReposClearAuditEntry' }
    | { __typename: 'MembersCanDeleteReposDisableAuditEntry' }
    | { __typename: 'MembersCanDeleteReposEnableAuditEntry' }
    | { __typename: 'MentionedEvent' }
    | { __typename: 'MergeQueue' }
    | { __typename: 'MergeQueueEntry' }
    | { __typename: 'MergedEvent' }
    | { __typename: 'MigrationSource' }
    | { __typename: 'Milestone' }
    | { __typename: 'MilestonedEvent' }
    | { __typename: 'MovedColumnsInProjectEvent' }
    | { __typename: 'OIDCProvider' }
    | { __typename: 'OauthApplicationCreateAuditEntry' }
    | { __typename: 'OrgAddBillingManagerAuditEntry' }
    | { __typename: 'OrgAddMemberAuditEntry' }
    | { __typename: 'OrgBlockUserAuditEntry' }
    | { __typename: 'OrgConfigDisableCollaboratorsOnlyAuditEntry' }
    | { __typename: 'OrgConfigEnableCollaboratorsOnlyAuditEntry' }
    | { __typename: 'OrgCreateAuditEntry' }
    | { __typename: 'OrgDisableOauthAppRestrictionsAuditEntry' }
    | { __typename: 'OrgDisableSamlAuditEntry' }
    | { __typename: 'OrgDisableTwoFactorRequirementAuditEntry' }
    | { __typename: 'OrgEnableOauthAppRestrictionsAuditEntry' }
    | { __typename: 'OrgEnableSamlAuditEntry' }
    | { __typename: 'OrgEnableTwoFactorRequirementAuditEntry' }
    | { __typename: 'OrgInviteMemberAuditEntry' }
    | { __typename: 'OrgInviteToBusinessAuditEntry' }
    | { __typename: 'OrgOauthAppAccessApprovedAuditEntry' }
    | { __typename: 'OrgOauthAppAccessBlockedAuditEntry' }
    | { __typename: 'OrgOauthAppAccessDeniedAuditEntry' }
    | { __typename: 'OrgOauthAppAccessRequestedAuditEntry' }
    | { __typename: 'OrgOauthAppAccessUnblockedAuditEntry' }
    | { __typename: 'OrgRemoveBillingManagerAuditEntry' }
    | { __typename: 'OrgRemoveMemberAuditEntry' }
    | { __typename: 'OrgRemoveOutsideCollaboratorAuditEntry' }
    | { __typename: 'OrgRestoreMemberAuditEntry' }
    | { __typename: 'OrgUnblockUserAuditEntry' }
    | { __typename: 'OrgUpdateDefaultRepositoryPermissionAuditEntry' }
    | { __typename: 'OrgUpdateMemberAuditEntry' }
    | { __typename: 'OrgUpdateMemberRepositoryCreationPermissionAuditEntry' }
    | { __typename: 'OrgUpdateMemberRepositoryInvitationPermissionAuditEntry' }
    | { __typename: 'Organization' }
    | { __typename: 'OrganizationIdentityProvider' }
    | { __typename: 'OrganizationInvitation' }
    | { __typename: 'OrganizationMigration' }
    | { __typename: 'Package' }
    | { __typename: 'PackageFile' }
    | { __typename: 'PackageTag' }
    | { __typename: 'PackageVersion' }
    | { __typename: 'ParentIssueAddedEvent' }
    | { __typename: 'ParentIssueRemovedEvent' }
    | { __typename: 'PendingAssigneeSuggestion' }
    | { __typename: 'PendingCloseSuggestion' }
    | { __typename: 'PendingFieldSuggestion' }
    | { __typename: 'PendingLabelSuggestion' }
    | { __typename: 'PendingTypeSuggestion' }
    | { __typename: 'PinnedDiscussion' }
    | { __typename: 'PinnedEnvironment' }
    | { __typename: 'PinnedEvent' }
    | { __typename: 'PinnedIssue' }
    | { __typename: 'PinnedIssueComment' }
    | { __typename: 'PrivateRepositoryForkingDisableAuditEntry' }
    | { __typename: 'PrivateRepositoryForkingEnableAuditEntry' }
    | { __typename: 'Project' }
    | { __typename: 'ProjectCard' }
    | { __typename: 'ProjectColumn' }
    | { __typename: 'ProjectV2' }
    | { __typename: 'ProjectV2Field' }
    | { __typename: 'ProjectV2Item' }
    | { __typename: 'ProjectV2ItemFieldDateValue' }
    | { __typename: 'ProjectV2ItemFieldIterationValue' }
    | { __typename: 'ProjectV2ItemFieldMultiSelectValue' }
    | { __typename: 'ProjectV2ItemFieldNumberValue' }
    | { __typename: 'ProjectV2ItemFieldSingleSelectValue' }
    | { __typename: 'ProjectV2ItemFieldTextValue' }
    | { __typename: 'ProjectV2ItemStatusChangedEvent' }
    | { __typename: 'ProjectV2IterationField' }
    | { __typename: 'ProjectV2MultiSelectField' }
    | { __typename: 'ProjectV2SingleSelectField' }
    | { __typename: 'ProjectV2StatusUpdate' }
    | { __typename: 'ProjectV2View' }
    | { __typename: 'ProjectV2Workflow' }
    | { __typename: 'PublicKey' }
    | { __typename: 'PullRequest', id: string, number: number, state: PullRequestState, isDraft: boolean, title: string, createdAt: string, mergedAt: string | null, closedAt: string | null, baseRefName: string, baseRefOid: string, headRefName: string, headRefOid: string, isCrossRepository: boolean, repository: { nameWithOwner: string }, author:
        | { __typename: 'Bot', login: string }
        | { __typename: 'EnterpriseUserAccount', login: string }
        | { __typename: 'Mannequin', login: string }
        | { __typename: 'Organization', login: string }
        | { __typename: 'User', login: string }
       | null, baseRef: { refUpdateRule: { pattern: string } | null } | null, mergeCommit: { oid: string, parents: { nodes: Array<{ oid: string } | null> | null } } | null, commits: { nodes: Array<{ commit: { oid: string, parents: { nodes: Array<{ oid: string } | null> | null } } } | null> | null }, moves: { nodes: Array<
          | { __typename: 'AddedToMergeQueueEvent' }
          | { __typename: 'AddedToProjectEvent' }
          | { __typename: 'AddedToProjectV2Event' }
          | { __typename: 'AddedToStackEvent' }
          | { __typename: 'AssignedEvent' }
          | { __typename: 'AutoMergeDisabledEvent' }
          | { __typename: 'AutoMergeEnabledEvent' }
          | { __typename: 'AutoRebaseEnabledEvent' }
          | { __typename: 'AutoSquashEnabledEvent' }
          | { __typename: 'AutomaticBaseChangeFailedEvent' }
          | { __typename: 'AutomaticBaseChangeSucceededEvent', createdAt: string, oldBase: string, newBase: string }
          | { __typename: 'BaseRefChangedEvent', createdAt: string, previousRefName: string, currentRefName: string }
          | { __typename: 'BaseRefDeletedEvent' }
          | { __typename: 'BaseRefForcePushedEvent' }
          | { __typename: 'BlockedByAddedEvent' }
          | { __typename: 'BlockedByRemovedEvent' }
          | { __typename: 'BlockingAddedEvent' }
          | { __typename: 'BlockingRemovedEvent' }
          | { __typename: 'ClosedEvent' }
          | { __typename: 'CommentDeletedEvent' }
          | { __typename: 'ConnectedEvent' }
          | { __typename: 'ConvertToDraftEvent' }
          | { __typename: 'ConvertedFromDraftEvent' }
          | { __typename: 'ConvertedNoteToIssueEvent' }
          | { __typename: 'ConvertedToDiscussionEvent' }
          | { __typename: 'CrossReferencedEvent' }
          | { __typename: 'DemilestonedEvent' }
          | { __typename: 'DeployedEvent' }
          | { __typename: 'DeploymentEnvironmentChangedEvent' }
          | { __typename: 'DisconnectedEvent' }
          | { __typename: 'HeadRefDeletedEvent', createdAt: string }
          | { __typename: 'HeadRefForcePushedEvent' }
          | { __typename: 'HeadRefRestoredEvent' }
          | { __typename: 'IssueComment' }
          | { __typename: 'IssueCommentPinnedEvent' }
          | { __typename: 'IssueCommentUnpinnedEvent' }
          | { __typename: 'IssueFieldAddedEvent' }
          | { __typename: 'IssueFieldChangedEvent' }
          | { __typename: 'IssueFieldRemovedEvent' }
          | { __typename: 'IssueTypeAddedEvent' }
          | { __typename: 'IssueTypeChangedEvent' }
          | { __typename: 'IssueTypeRemovedEvent' }
          | { __typename: 'LabeledEvent' }
          | { __typename: 'LockedEvent' }
          | { __typename: 'MarkedAsDuplicateEvent' }
          | { __typename: 'MentionedEvent' }
          | { __typename: 'MergedEvent' }
          | { __typename: 'MilestonedEvent' }
          | { __typename: 'MovedColumnsInProjectEvent' }
          | { __typename: 'ParentIssueAddedEvent' }
          | { __typename: 'ParentIssueRemovedEvent' }
          | { __typename: 'PinnedEvent' }
          | { __typename: 'ProjectV2ItemStatusChangedEvent' }
          | { __typename: 'PullRequestCommit' }
          | { __typename: 'PullRequestCommitCommentThread' }
          | { __typename: 'PullRequestReview' }
          | { __typename: 'PullRequestReviewThread' }
          | { __typename: 'PullRequestRevisionMarker' }
          | { __typename: 'ReadyForReviewEvent' }
          | { __typename: 'ReferencedEvent' }
          | { __typename: 'RemovedFromMergeQueueEvent' }
          | { __typename: 'RemovedFromProjectEvent' }
          | { __typename: 'RemovedFromProjectV2Event' }
          | { __typename: 'RemovedFromStackEvent' }
          | { __typename: 'RenamedTitleEvent' }
          | { __typename: 'ReopenedEvent' }
          | { __typename: 'ReviewDismissedEvent' }
          | { __typename: 'ReviewRequestRemovedEvent' }
          | { __typename: 'ReviewRequestedEvent' }
          | { __typename: 'SubIssueAddedEvent' }
          | { __typename: 'SubIssueRemovedEvent' }
          | { __typename: 'SubscribedEvent' }
          | { __typename: 'TransferredEvent' }
          | { __typename: 'UnassignedEvent' }
          | { __typename: 'UnlabeledEvent' }
          | { __typename: 'UnlockedEvent' }
          | { __typename: 'UnmarkedAsDuplicateEvent' }
          | { __typename: 'UnpinnedEvent' }
          | { __typename: 'UnsubscribedEvent' }
          | { __typename: 'UserBlockedEvent' }
         | null> | null }, stackEntry: { position: number, stack: { number: number } | null } | null }
    | { __typename: 'PullRequestCommit' }
    | { __typename: 'PullRequestCommitCommentThread' }
    | { __typename: 'PullRequestReview' }
    | { __typename: 'PullRequestReviewComment' }
    | { __typename: 'PullRequestReviewThread' }
    | { __typename: 'PullRequestStack' }
    | { __typename: 'PullRequestStackEntry' }
    | { __typename: 'PullRequestThread' }
    | { __typename: 'Push' }
    | { __typename: 'PushAllowance' }
    | { __typename: 'Query' }
    | { __typename: 'Reaction' }
    | { __typename: 'ReadyForReviewEvent' }
    | { __typename: 'Ref' }
    | { __typename: 'ReferencedEvent' }
    | { __typename: 'Release' }
    | { __typename: 'ReleaseAsset' }
    | { __typename: 'RemovedFromMergeQueueEvent' }
    | { __typename: 'RemovedFromProjectEvent' }
    | { __typename: 'RemovedFromProjectV2Event' }
    | { __typename: 'RemovedFromStackEvent' }
    | { __typename: 'RenamedTitleEvent' }
    | { __typename: 'ReopenedEvent' }
    | { __typename: 'RepoAccessAuditEntry' }
    | { __typename: 'RepoAddMemberAuditEntry' }
    | { __typename: 'RepoAddTopicAuditEntry' }
    | { __typename: 'RepoArchivedAuditEntry' }
    | { __typename: 'RepoChangeMergeSettingAuditEntry' }
    | { __typename: 'RepoConfigDisableAnonymousGitAccessAuditEntry' }
    | { __typename: 'RepoConfigDisableCollaboratorsOnlyAuditEntry' }
    | { __typename: 'RepoConfigDisableContributorsOnlyAuditEntry' }
    | { __typename: 'RepoConfigDisableSockpuppetDisallowedAuditEntry' }
    | { __typename: 'RepoConfigEnableAnonymousGitAccessAuditEntry' }
    | { __typename: 'RepoConfigEnableCollaboratorsOnlyAuditEntry' }
    | { __typename: 'RepoConfigEnableContributorsOnlyAuditEntry' }
    | { __typename: 'RepoConfigEnableSockpuppetDisallowedAuditEntry' }
    | { __typename: 'RepoConfigLockAnonymousGitAccessAuditEntry' }
    | { __typename: 'RepoConfigUnlockAnonymousGitAccessAuditEntry' }
    | { __typename: 'RepoCreateAuditEntry' }
    | { __typename: 'RepoDestroyAuditEntry' }
    | { __typename: 'RepoRemoveMemberAuditEntry' }
    | { __typename: 'RepoRemoveTopicAuditEntry' }
    | { __typename: 'Repository' }
    | { __typename: 'RepositoryCustomProperty' }
    | { __typename: 'RepositoryInvitation' }
    | { __typename: 'RepositoryMigration' }
    | { __typename: 'RepositoryRule' }
    | { __typename: 'RepositoryRuleset' }
    | { __typename: 'RepositoryRulesetBypassActor' }
    | { __typename: 'RepositoryTopic' }
    | { __typename: 'RepositoryVisibilityChangeDisableAuditEntry' }
    | { __typename: 'RepositoryVisibilityChangeEnableAuditEntry' }
    | { __typename: 'RepositoryVulnerabilityAlert' }
    | { __typename: 'ReviewDismissalAllowance' }
    | { __typename: 'ReviewDismissedEvent' }
    | { __typename: 'ReviewRequest' }
    | { __typename: 'ReviewRequestRemovedEvent' }
    | { __typename: 'ReviewRequestedEvent' }
    | { __typename: 'SavedReply' }
    | { __typename: 'SecurityAdvisory' }
    | { __typename: 'SponsorsActivity' }
    | { __typename: 'SponsorsListing' }
    | { __typename: 'SponsorsListingFeaturedItem' }
    | { __typename: 'SponsorsTier' }
    | { __typename: 'Sponsorship' }
    | { __typename: 'SponsorshipNewsletter' }
    | { __typename: 'Status' }
    | { __typename: 'StatusCheckRollup' }
    | { __typename: 'StatusContext' }
    | { __typename: 'SubIssueAddedEvent' }
    | { __typename: 'SubIssueRemovedEvent' }
    | { __typename: 'SubscribedEvent' }
    | { __typename: 'Tag' }
    | { __typename: 'Team' }
    | { __typename: 'TeamAddMemberAuditEntry' }
    | { __typename: 'TeamAddRepositoryAuditEntry' }
    | { __typename: 'TeamChangeParentTeamAuditEntry' }
    | { __typename: 'TeamRemoveMemberAuditEntry' }
    | { __typename: 'TeamRemoveRepositoryAuditEntry' }
    | { __typename: 'Topic' }
    | { __typename: 'TransferredEvent' }
    | { __typename: 'Tree' }
    | { __typename: 'UnassignedEvent' }
    | { __typename: 'UnlabeledEvent' }
    | { __typename: 'UnlockedEvent' }
    | { __typename: 'UnmarkedAsDuplicateEvent' }
    | { __typename: 'UnpinnedEvent' }
    | { __typename: 'UnsubscribedEvent' }
    | { __typename: 'User' }
    | { __typename: 'UserBlockedEvent' }
    | { __typename: 'UserContentEdit' }
    | { __typename: 'UserList' }
    | { __typename: 'UserNamespaceRepository' }
    | { __typename: 'UserStatus' }
    | { __typename: 'VerifiableDomain' }
    | { __typename: 'Workflow' }
    | { __typename: 'WorkflowRun' }
    | { __typename: 'WorkflowRunFile' }
   | null> };

export type SubmitPullRequestReviewMutationVariables = Exact<{
  pullRequestReviewId: string;
  event: PullRequestReviewEvent;
  body: string | null | undefined;
}>;


export type SubmitPullRequestReviewMutation = { submitPullRequestReview: { pullRequestReview: { id: string, state: PullRequestReviewState } | null, now: { id: string, body: string, state: PullRequestReviewState, createdAt: string, submittedAt: string | null, lastEditedAt: string | null, url: string, isMinimized: boolean, author:
        | { __typename: 'Bot', login: string }
        | { __typename: 'EnterpriseUserAccount', login: string }
        | { __typename: 'Mannequin', login: string }
        | { __typename: 'Organization', login: string }
        | { __typename: 'User', login: string }
       | null, commit: { oid: string } | null, comments: { totalCount: number }, replies: { nodes: Array<{ replyTo: { id: string } | null } | null> | null } } | null } | null };

export type TermsAccessQueryVariables = Exact<{
  owner: string;
  name: string;
}>;


export type TermsAccessQuery = { repository: { id: string, viewerPermission: RepositoryPermission | null } | null };

export type TermsPullQueryVariables = Exact<{
  owner: string;
  name: string;
  number: number;
}>;


export type TermsPullQuery = { repository: { pullRequest: { state: PullRequestState } | null } | null };

export type TimelineQueryVariables = Exact<{
  owner: string;
  name: string;
  number: number;
  last: number;
  before: string | null | undefined;
}>;


export type TimelineQuery = { rateLimit: { cost: number, limit: number, remaining: number, used: number, resetAt: string } | null, repository: { pullRequest: { body: string, createdAt: string, lastEditedAt: string | null, author:
        | { __typename: 'Bot', login: string }
        | { __typename: 'EnterpriseUserAccount', login: string }
        | { __typename: 'Mannequin', login: string }
        | { __typename: 'Organization', login: string }
        | { __typename: 'User', login: string }
       | null, timelineEvents: { updatedAt: string }, timelineItems: { filteredCount: number, pageInfo: { hasPreviousPage: boolean, startCursor: string | null }, edges: Array<{ cursor: string, node:
            | { __typename: 'AddedToMergeQueueEvent', createdAt: string, actor:
                | { __typename: 'Bot', login: string }
                | { __typename: 'EnterpriseUserAccount', login: string }
                | { __typename: 'Mannequin', login: string }
                | { __typename: 'Organization', login: string }
                | { __typename: 'User', login: string }
               | null }
            | { __typename: 'AddedToProjectEvent' }
            | { __typename: 'AddedToProjectV2Event' }
            | { __typename: 'AddedToStackEvent', createdAt: string, stackNumber: number | null, actor:
                | { __typename: 'Bot', login: string }
                | { __typename: 'EnterpriseUserAccount', login: string }
                | { __typename: 'Mannequin', login: string }
                | { __typename: 'Organization', login: string }
                | { __typename: 'User', login: string }
               | null }
            | { __typename: 'AssignedEvent', createdAt: string, actor:
                | { __typename: 'Bot', login: string }
                | { __typename: 'EnterpriseUserAccount', login: string }
                | { __typename: 'Mannequin', login: string }
                | { __typename: 'Organization', login: string }
                | { __typename: 'User', login: string }
               | null, assignee:
                | { __typename: 'Bot', login: string }
                | { __typename: 'Mannequin', login: string }
                | { __typename: 'Organization', login: string }
                | { __typename: 'User', login: string }
               | null }
            | { __typename: 'AutoMergeDisabledEvent', createdAt: string, reason: string | null, actor:
                | { __typename: 'Bot', login: string }
                | { __typename: 'EnterpriseUserAccount', login: string }
                | { __typename: 'Mannequin', login: string }
                | { __typename: 'Organization', login: string }
                | { __typename: 'User', login: string }
               | null }
            | { __typename: 'AutoMergeEnabledEvent', createdAt: string, actor:
                | { __typename: 'Bot', login: string }
                | { __typename: 'EnterpriseUserAccount', login: string }
                | { __typename: 'Mannequin', login: string }
                | { __typename: 'Organization', login: string }
                | { __typename: 'User', login: string }
               | null }
            | { __typename: 'AutoRebaseEnabledEvent', createdAt: string, actor:
                | { __typename: 'Bot', login: string }
                | { __typename: 'EnterpriseUserAccount', login: string }
                | { __typename: 'Mannequin', login: string }
                | { __typename: 'Organization', login: string }
                | { __typename: 'User', login: string }
               | null }
            | { __typename: 'AutoSquashEnabledEvent', createdAt: string, actor:
                | { __typename: 'Bot', login: string }
                | { __typename: 'EnterpriseUserAccount', login: string }
                | { __typename: 'Mannequin', login: string }
                | { __typename: 'Organization', login: string }
                | { __typename: 'User', login: string }
               | null }
            | { __typename: 'AutomaticBaseChangeFailedEvent', createdAt: string, oldBase: string, newBase: string, actor:
                | { __typename: 'Bot', login: string }
                | { __typename: 'EnterpriseUserAccount', login: string }
                | { __typename: 'Mannequin', login: string }
                | { __typename: 'Organization', login: string }
                | { __typename: 'User', login: string }
               | null }
            | { __typename: 'AutomaticBaseChangeSucceededEvent', createdAt: string, oldBase: string, newBase: string, actor:
                | { __typename: 'Bot', login: string }
                | { __typename: 'EnterpriseUserAccount', login: string }
                | { __typename: 'Mannequin', login: string }
                | { __typename: 'Organization', login: string }
                | { __typename: 'User', login: string }
               | null }
            | { __typename: 'BaseRefChangedEvent', createdAt: string, previousRefName: string, currentRefName: string, actor:
                | { __typename: 'Bot', login: string }
                | { __typename: 'EnterpriseUserAccount', login: string }
                | { __typename: 'Mannequin', login: string }
                | { __typename: 'Organization', login: string }
                | { __typename: 'User', login: string }
               | null }
            | { __typename: 'BaseRefDeletedEvent' }
            | { __typename: 'BaseRefForcePushedEvent', createdAt: string, actor:
                | { __typename: 'Bot', login: string }
                | { __typename: 'EnterpriseUserAccount', login: string }
                | { __typename: 'Mannequin', login: string }
                | { __typename: 'Organization', login: string }
                | { __typename: 'User', login: string }
               | null, beforeCommit: { oid: string } | null, afterCommit: { oid: string } | null }
            | { __typename: 'BlockedByAddedEvent' }
            | { __typename: 'BlockedByRemovedEvent' }
            | { __typename: 'BlockingAddedEvent' }
            | { __typename: 'BlockingRemovedEvent' }
            | { __typename: 'ClosedEvent', createdAt: string, actor:
                | { __typename: 'Bot', login: string }
                | { __typename: 'EnterpriseUserAccount', login: string }
                | { __typename: 'Mannequin', login: string }
                | { __typename: 'Organization', login: string }
                | { __typename: 'User', login: string }
               | null }
            | { __typename: 'CommentDeletedEvent' }
            | { __typename: 'ConnectedEvent' }
            | { __typename: 'ConvertToDraftEvent', createdAt: string, actor:
                | { __typename: 'Bot', login: string }
                | { __typename: 'EnterpriseUserAccount', login: string }
                | { __typename: 'Mannequin', login: string }
                | { __typename: 'Organization', login: string }
                | { __typename: 'User', login: string }
               | null }
            | { __typename: 'ConvertedFromDraftEvent' }
            | { __typename: 'ConvertedNoteToIssueEvent' }
            | { __typename: 'ConvertedToDiscussionEvent' }
            | { __typename: 'CrossReferencedEvent', createdAt: string, willCloseTarget: boolean, actor:
                | { __typename: 'Bot', login: string }
                | { __typename: 'EnterpriseUserAccount', login: string }
                | { __typename: 'Mannequin', login: string }
                | { __typename: 'Organization', login: string }
                | { __typename: 'User', login: string }
               | null, source:
                | { __typename: 'Issue', number: number, title: string, url: string, repository: { nameWithOwner: string } }
                | { __typename: 'PullRequest', number: number, title: string, url: string, repository: { nameWithOwner: string } }
               }
            | { __typename: 'DemilestonedEvent' }
            | { __typename: 'DeployedEvent', createdAt: string, actor:
                | { __typename: 'Bot', login: string }
                | { __typename: 'EnterpriseUserAccount', login: string }
                | { __typename: 'Mannequin', login: string }
                | { __typename: 'Organization', login: string }
                | { __typename: 'User', login: string }
               | null, deployment: { environment: string | null, latestStatus: { state: DeploymentStatusState } | null } }
            | { __typename: 'DeploymentEnvironmentChangedEvent', createdAt: string, actor:
                | { __typename: 'Bot', login: string }
                | { __typename: 'EnterpriseUserAccount', login: string }
                | { __typename: 'Mannequin', login: string }
                | { __typename: 'Organization', login: string }
                | { __typename: 'User', login: string }
               | null, deploymentStatus: { state: DeploymentStatusState, deployment: { environment: string | null } } }
            | { __typename: 'DisconnectedEvent' }
            | { __typename: 'HeadRefDeletedEvent' }
            | { __typename: 'HeadRefForcePushedEvent', createdAt: string, actor:
                | { __typename: 'Bot', login: string }
                | { __typename: 'EnterpriseUserAccount', login: string }
                | { __typename: 'Mannequin', login: string }
                | { __typename: 'Organization', login: string }
                | { __typename: 'User', login: string }
               | null, beforeCommit: { oid: string } | null, afterCommit: { oid: string } | null }
            | { __typename: 'HeadRefRestoredEvent' }
            | { __typename: 'IssueComment', id: string, body: string, createdAt: string, lastEditedAt: string | null, url: string, isMinimized: boolean, minimizedReason: string | null, viewerCanUpdate: boolean, viewerCanDelete: boolean, author:
                | { __typename: 'Bot', login: string }
                | { __typename: 'EnterpriseUserAccount', login: string }
                | { __typename: 'Mannequin', login: string }
                | { __typename: 'Organization', login: string }
                | { __typename: 'User', login: string }
               | null }
            | { __typename: 'IssueCommentPinnedEvent' }
            | { __typename: 'IssueCommentUnpinnedEvent' }
            | { __typename: 'IssueFieldAddedEvent' }
            | { __typename: 'IssueFieldChangedEvent' }
            | { __typename: 'IssueFieldRemovedEvent' }
            | { __typename: 'IssueTypeAddedEvent' }
            | { __typename: 'IssueTypeChangedEvent' }
            | { __typename: 'IssueTypeRemovedEvent' }
            | { __typename: 'LabeledEvent', createdAt: string, actor:
                | { __typename: 'Bot', login: string }
                | { __typename: 'EnterpriseUserAccount', login: string }
                | { __typename: 'Mannequin', login: string }
                | { __typename: 'Organization', login: string }
                | { __typename: 'User', login: string }
               | null, label: { name: string, color: string } }
            | { __typename: 'LockedEvent' }
            | { __typename: 'MarkedAsDuplicateEvent' }
            | { __typename: 'MentionedEvent' }
            | { __typename: 'MergedEvent', createdAt: string, mergeRefName: string, actor:
                | { __typename: 'Bot', login: string }
                | { __typename: 'EnterpriseUserAccount', login: string }
                | { __typename: 'Mannequin', login: string }
                | { __typename: 'Organization', login: string }
                | { __typename: 'User', login: string }
               | null, commit: { oid: string } | null }
            | { __typename: 'MilestonedEvent' }
            | { __typename: 'MovedColumnsInProjectEvent' }
            | { __typename: 'ParentIssueAddedEvent' }
            | { __typename: 'ParentIssueRemovedEvent' }
            | { __typename: 'PinnedEvent' }
            | { __typename: 'ProjectV2ItemStatusChangedEvent' }
            | { __typename: 'PullRequestCommit', gitCommit: { oid: string, messageHeadline: string, committedDate: string, author: { name: string | null, user: { login: string } | null } | null, statusCheckRollup: { state: StatusState } | null } }
            | { __typename: 'PullRequestCommitCommentThread' }
            | { __typename: 'PullRequestReview', id: string, body: string, state: PullRequestReviewState, createdAt: string, submittedAt: string | null, lastEditedAt: string | null, url: string, isMinimized: boolean, author:
                | { __typename: 'Bot', login: string }
                | { __typename: 'EnterpriseUserAccount', login: string }
                | { __typename: 'Mannequin', login: string }
                | { __typename: 'Organization', login: string }
                | { __typename: 'User', login: string }
               | null, commit: { oid: string } | null, comments: { totalCount: number } }
            | { __typename: 'PullRequestReviewThread' }
            | { __typename: 'PullRequestRevisionMarker' }
            | { __typename: 'ReadyForReviewEvent', createdAt: string, actor:
                | { __typename: 'Bot', login: string }
                | { __typename: 'EnterpriseUserAccount', login: string }
                | { __typename: 'Mannequin', login: string }
                | { __typename: 'Organization', login: string }
                | { __typename: 'User', login: string }
               | null }
            | { __typename: 'ReferencedEvent' }
            | { __typename: 'RemovedFromMergeQueueEvent', createdAt: string, reason: string | null, actor:
                | { __typename: 'Bot', login: string }
                | { __typename: 'EnterpriseUserAccount', login: string }
                | { __typename: 'Mannequin', login: string }
                | { __typename: 'Organization', login: string }
                | { __typename: 'User', login: string }
               | null }
            | { __typename: 'RemovedFromProjectEvent' }
            | { __typename: 'RemovedFromProjectV2Event' }
            | { __typename: 'RemovedFromStackEvent', createdAt: string, stackNumber: number | null, actor:
                | { __typename: 'Bot', login: string }
                | { __typename: 'EnterpriseUserAccount', login: string }
                | { __typename: 'Mannequin', login: string }
                | { __typename: 'Organization', login: string }
                | { __typename: 'User', login: string }
               | null }
            | { __typename: 'RenamedTitleEvent' }
            | { __typename: 'ReopenedEvent', createdAt: string, actor:
                | { __typename: 'Bot', login: string }
                | { __typename: 'EnterpriseUserAccount', login: string }
                | { __typename: 'Mannequin', login: string }
                | { __typename: 'Organization', login: string }
                | { __typename: 'User', login: string }
               | null }
            | { __typename: 'ReviewDismissedEvent', createdAt: string, dismissalMessage: string | null, previousReviewState: PullRequestReviewState, actor:
                | { __typename: 'Bot', login: string }
                | { __typename: 'EnterpriseUserAccount', login: string }
                | { __typename: 'Mannequin', login: string }
                | { __typename: 'Organization', login: string }
                | { __typename: 'User', login: string }
               | null, review: { id: string, author:
                  | { __typename: 'Bot', login: string }
                  | { __typename: 'EnterpriseUserAccount', login: string }
                  | { __typename: 'Mannequin', login: string }
                  | { __typename: 'Organization', login: string }
                  | { __typename: 'User', login: string }
                 | null } | null }
            | { __typename: 'ReviewRequestRemovedEvent', createdAt: string, actor:
                | { __typename: 'Bot', login: string }
                | { __typename: 'EnterpriseUserAccount', login: string }
                | { __typename: 'Mannequin', login: string }
                | { __typename: 'Organization', login: string }
                | { __typename: 'User', login: string }
               | null, requestedReviewer:
                | { __typename: 'Bot', login: string }
                | { __typename: 'EnterpriseTeam', slug: string }
                | { __typename: 'Mannequin', login: string }
                | { __typename: 'Team', combinedSlug: string }
                | { __typename: 'User', login: string }
               | null }
            | { __typename: 'ReviewRequestedEvent', createdAt: string, actor:
                | { __typename: 'Bot', login: string }
                | { __typename: 'EnterpriseUserAccount', login: string }
                | { __typename: 'Mannequin', login: string }
                | { __typename: 'Organization', login: string }
                | { __typename: 'User', login: string }
               | null, requestedReviewer:
                | { __typename: 'Bot', login: string }
                | { __typename: 'EnterpriseTeam', slug: string }
                | { __typename: 'Mannequin', login: string }
                | { __typename: 'Team', combinedSlug: string }
                | { __typename: 'User', login: string }
               | null }
            | { __typename: 'SubIssueAddedEvent' }
            | { __typename: 'SubIssueRemovedEvent' }
            | { __typename: 'SubscribedEvent' }
            | { __typename: 'TransferredEvent' }
            | { __typename: 'UnassignedEvent', createdAt: string, actor:
                | { __typename: 'Bot', login: string }
                | { __typename: 'EnterpriseUserAccount', login: string }
                | { __typename: 'Mannequin', login: string }
                | { __typename: 'Organization', login: string }
                | { __typename: 'User', login: string }
               | null, assignee:
                | { __typename: 'Bot', login: string }
                | { __typename: 'Mannequin', login: string }
                | { __typename: 'Organization', login: string }
                | { __typename: 'User', login: string }
               | null }
            | { __typename: 'UnlabeledEvent', createdAt: string, actor:
                | { __typename: 'Bot', login: string }
                | { __typename: 'EnterpriseUserAccount', login: string }
                | { __typename: 'Mannequin', login: string }
                | { __typename: 'Organization', login: string }
                | { __typename: 'User', login: string }
               | null, label: { name: string, color: string } }
            | { __typename: 'UnlockedEvent' }
            | { __typename: 'UnmarkedAsDuplicateEvent' }
            | { __typename: 'UnpinnedEvent' }
            | { __typename: 'UnsubscribedEvent' }
            | { __typename: 'UserBlockedEvent' }
           | null } | null> | null } } | null } | null };

export type TrunkRulesQueryVariables = Exact<{
  owner: string;
  name: string;
}>;


export type TrunkRulesQuery = { rateLimit: { cost: number, limit: number, remaining: number, used: number, resetAt: string } | null, repository: { rulesets: { nodes: Array<{ enforcement: RuleEnforcement, conditions: { refName: { include: Array<string>, exclude: Array<string> } | null }, rules: { nodes: Array<{ type: RepositoryRuleType } | null> | null } | null } | null> | null } | null } | null };

export type UnmarkFileAsViewedMutationVariables = Exact<{
  pullRequestId: string;
  path: string;
}>;


export type UnmarkFileAsViewedMutation = { unmarkFileAsViewed: { pullRequest: { id: string } | null } | null };

export type UnresolveReviewThreadMutationVariables = Exact<{
  threadId: string;
}>;


export type UnresolveReviewThreadMutation = { unresolveReviewThread: { thread: { id: string, isResolved: boolean } | null, now: { id: string, path: string, subjectType: PullRequestReviewThreadSubjectType, diffSide: DiffSide, startDiffSide: DiffSide | null, line: number | null, startLine: number | null, originalLine: number | null, originalStartLine: number | null, isOutdated: boolean, isResolved: boolean, viewerCanReply: boolean, viewerCanResolve: boolean, viewerCanUnresolve: boolean } | null } | null };

export type UpdateIssueCommentMutationVariables = Exact<{
  id: string;
  body: string;
}>;


export type UpdateIssueCommentMutation = { updateIssueComment: { issueComment: { id: string } | null, now: { id: string, body: string, createdAt: string, lastEditedAt: string | null, url: string, isMinimized: boolean, minimizedReason: string | null, viewerCanUpdate: boolean, viewerCanDelete: boolean, author:
        | { __typename: 'Bot', login: string }
        | { __typename: 'EnterpriseUserAccount', login: string }
        | { __typename: 'Mannequin', login: string }
        | { __typename: 'Organization', login: string }
        | { __typename: 'User', login: string }
       | null } | null } | null };

export type UpdatePullRequestReviewCommentMutationVariables = Exact<{
  id: string;
  body: string;
}>;


export type UpdatePullRequestReviewCommentMutation = { updatePullRequestReviewComment: { pullRequestReviewComment: { id: string } | null, now: { id: string, body: string, state: PullRequestReviewCommentState, createdAt: string, url: string, isMinimized: boolean, minimizedReason: string | null, viewerCanUpdate: boolean, viewerCanDelete: boolean, author:
        | { __typename: 'Bot', login: string }
        | { __typename: 'EnterpriseUserAccount', login: string }
        | { __typename: 'Mannequin', login: string }
        | { __typename: 'Organization', login: string }
        | { __typename: 'User', login: string }
       | null, commit: { oid: string } | null, originalCommit: { oid: string } | null, pullRequestReview: { id: string } | null } | null } | null };

export type ViewerQueryVariables = Exact<{ [key: string]: never; }>;


export type ViewerQuery = { viewer: { login: string, databaseId: number | null, name: string | null, avatarUrl: string } };

export type WrittenNowQueryVariables = Exact<{
  owner: string;
  name: string;
  number: number;
  ids: Array<string> | string;
}>;


export type WrittenNowQuery = { rateLimit: { cost: number, limit: number, remaining: number, used: number, resetAt: string } | null, repository: { pullRequest: { id: string } | null } | null, nodes: Array<
    | { __typename: 'AddedToMergeQueueEvent', id: string }
    | { __typename: 'AddedToProjectEvent', id: string }
    | { __typename: 'AddedToProjectV2Event', id: string }
    | { __typename: 'AddedToStackEvent', id: string }
    | { __typename: 'App', id: string }
    | { __typename: 'AssignedEvent', id: string }
    | { __typename: 'AutoMergeDisabledEvent', id: string }
    | { __typename: 'AutoMergeEnabledEvent', id: string }
    | { __typename: 'AutoRebaseEnabledEvent', id: string }
    | { __typename: 'AutoSquashEnabledEvent', id: string }
    | { __typename: 'AutomaticBaseChangeFailedEvent', id: string }
    | { __typename: 'AutomaticBaseChangeSucceededEvent', id: string }
    | { __typename: 'BaseRefChangedEvent', id: string }
    | { __typename: 'BaseRefDeletedEvent', id: string }
    | { __typename: 'BaseRefForcePushedEvent', id: string }
    | { __typename: 'Blob', id: string }
    | { __typename: 'BlockedByAddedEvent', id: string }
    | { __typename: 'BlockedByRemovedEvent', id: string }
    | { __typename: 'BlockingAddedEvent', id: string }
    | { __typename: 'BlockingRemovedEvent', id: string }
    | { __typename: 'Bot', id: string }
    | { __typename: 'BranchProtectionRule', id: string }
    | { __typename: 'BypassForcePushAllowance', id: string }
    | { __typename: 'BypassPullRequestAllowance', id: string }
    | { __typename: 'CWE', id: string }
    | { __typename: 'CheckRun', id: string }
    | { __typename: 'CheckSuite', id: string }
    | { __typename: 'ClosedEvent', id: string }
    | { __typename: 'CodeOfConduct', id: string }
    | { __typename: 'CommentDeletedEvent', id: string }
    | { __typename: 'Commit', id: string }
    | { __typename: 'CommitComment', id: string }
    | { __typename: 'CommitCommentThread', id: string }
    | { __typename: 'Comparison', id: string }
    | { __typename: 'ConnectedEvent', id: string }
    | { __typename: 'ConvertToDraftEvent', id: string }
    | { __typename: 'ConvertedFromDraftEvent', id: string }
    | { __typename: 'ConvertedNoteToIssueEvent', id: string }
    | { __typename: 'ConvertedToDiscussionEvent', id: string }
    | { __typename: 'CrossReferencedEvent', id: string }
    | { __typename: 'DemilestonedEvent', id: string }
    | { __typename: 'DependencyGraphManifest', id: string }
    | { __typename: 'DeployKey', id: string }
    | { __typename: 'DeployedEvent', id: string }
    | { __typename: 'Deployment', id: string }
    | { __typename: 'DeploymentEnvironmentChangedEvent', id: string }
    | { __typename: 'DeploymentReview', id: string }
    | { __typename: 'DeploymentStatus', id: string }
    | { __typename: 'DisconnectedEvent', id: string }
    | { __typename: 'Discussion', id: string }
    | { __typename: 'DiscussionCategory', id: string }
    | { __typename: 'DiscussionComment', id: string }
    | { __typename: 'DiscussionPoll', id: string }
    | { __typename: 'DiscussionPollOption', id: string }
    | { __typename: 'DraftIssue', id: string }
    | { __typename: 'Enterprise', id: string }
    | { __typename: 'EnterpriseAdministratorInvitation', id: string }
    | { __typename: 'EnterpriseIdentityProvider', id: string }
    | { __typename: 'EnterpriseMemberInvitation', id: string }
    | { __typename: 'EnterpriseRepositoryInfo', id: string }
    | { __typename: 'EnterpriseServerInstallation', id: string }
    | { __typename: 'EnterpriseServerUserAccount', id: string }
    | { __typename: 'EnterpriseServerUserAccountEmail', id: string }
    | { __typename: 'EnterpriseServerUserAccountsUpload', id: string }
    | { __typename: 'EnterpriseTeam', id: string }
    | { __typename: 'EnterpriseUserAccount', id: string }
    | { __typename: 'Environment', id: string }
    | { __typename: 'ExternalIdentity', id: string }
    | { __typename: 'Gist', id: string }
    | { __typename: 'GistComment', id: string }
    | { __typename: 'HeadRefDeletedEvent', id: string }
    | { __typename: 'HeadRefForcePushedEvent', id: string }
    | { __typename: 'HeadRefRestoredEvent', id: string }
    | { __typename: 'IpAllowListEntry', id: string }
    | { __typename: 'Issue', id: string }
    | { __typename: 'IssueComment', id: string }
    | { __typename: 'IssueCommentPinnedEvent', id: string }
    | { __typename: 'IssueCommentUnpinnedEvent', id: string }
    | { __typename: 'IssueFieldAddedEvent', id: string }
    | { __typename: 'IssueFieldChangedEvent', id: string }
    | { __typename: 'IssueFieldDate', id: string }
    | { __typename: 'IssueFieldDateValue', id: string }
    | { __typename: 'IssueFieldMultiSelect', id: string }
    | { __typename: 'IssueFieldMultiSelectValue', id: string }
    | { __typename: 'IssueFieldNumber', id: string }
    | { __typename: 'IssueFieldNumberValue', id: string }
    | { __typename: 'IssueFieldRemovedEvent', id: string }
    | { __typename: 'IssueFieldSingleSelect', id: string }
    | { __typename: 'IssueFieldSingleSelectOption', id: string }
    | { __typename: 'IssueFieldSingleSelectValue', id: string }
    | { __typename: 'IssueFieldText', id: string }
    | { __typename: 'IssueFieldTextValue', id: string }
    | { __typename: 'IssueType', id: string }
    | { __typename: 'IssueTypeAddedEvent', id: string }
    | { __typename: 'IssueTypeChangedEvent', id: string }
    | { __typename: 'IssueTypeRemovedEvent', id: string }
    | { __typename: 'Label', id: string }
    | { __typename: 'LabeledEvent', id: string }
    | { __typename: 'Language', id: string }
    | { __typename: 'License', id: string }
    | { __typename: 'LinkedBranch', id: string }
    | { __typename: 'LockedEvent', id: string }
    | { __typename: 'Mannequin', id: string }
    | { __typename: 'MarkedAsDuplicateEvent', id: string }
    | { __typename: 'MarketplaceCategory', id: string }
    | { __typename: 'MarketplaceListing', id: string }
    | { __typename: 'MemberFeatureRequestNotification', id: string }
    | { __typename: 'MembersCanDeleteReposClearAuditEntry', id: string }
    | { __typename: 'MembersCanDeleteReposDisableAuditEntry', id: string }
    | { __typename: 'MembersCanDeleteReposEnableAuditEntry', id: string }
    | { __typename: 'MentionedEvent', id: string }
    | { __typename: 'MergeQueue', id: string }
    | { __typename: 'MergeQueueEntry', id: string }
    | { __typename: 'MergedEvent', id: string }
    | { __typename: 'MigrationSource', id: string }
    | { __typename: 'Milestone', id: string }
    | { __typename: 'MilestonedEvent', id: string }
    | { __typename: 'MovedColumnsInProjectEvent', id: string }
    | { __typename: 'OIDCProvider', id: string }
    | { __typename: 'OauthApplicationCreateAuditEntry', id: string }
    | { __typename: 'OrgAddBillingManagerAuditEntry', id: string }
    | { __typename: 'OrgAddMemberAuditEntry', id: string }
    | { __typename: 'OrgBlockUserAuditEntry', id: string }
    | { __typename: 'OrgConfigDisableCollaboratorsOnlyAuditEntry', id: string }
    | { __typename: 'OrgConfigEnableCollaboratorsOnlyAuditEntry', id: string }
    | { __typename: 'OrgCreateAuditEntry', id: string }
    | { __typename: 'OrgDisableOauthAppRestrictionsAuditEntry', id: string }
    | { __typename: 'OrgDisableSamlAuditEntry', id: string }
    | { __typename: 'OrgDisableTwoFactorRequirementAuditEntry', id: string }
    | { __typename: 'OrgEnableOauthAppRestrictionsAuditEntry', id: string }
    | { __typename: 'OrgEnableSamlAuditEntry', id: string }
    | { __typename: 'OrgEnableTwoFactorRequirementAuditEntry', id: string }
    | { __typename: 'OrgInviteMemberAuditEntry', id: string }
    | { __typename: 'OrgInviteToBusinessAuditEntry', id: string }
    | { __typename: 'OrgOauthAppAccessApprovedAuditEntry', id: string }
    | { __typename: 'OrgOauthAppAccessBlockedAuditEntry', id: string }
    | { __typename: 'OrgOauthAppAccessDeniedAuditEntry', id: string }
    | { __typename: 'OrgOauthAppAccessRequestedAuditEntry', id: string }
    | { __typename: 'OrgOauthAppAccessUnblockedAuditEntry', id: string }
    | { __typename: 'OrgRemoveBillingManagerAuditEntry', id: string }
    | { __typename: 'OrgRemoveMemberAuditEntry', id: string }
    | { __typename: 'OrgRemoveOutsideCollaboratorAuditEntry', id: string }
    | { __typename: 'OrgRestoreMemberAuditEntry', id: string }
    | { __typename: 'OrgUnblockUserAuditEntry', id: string }
    | { __typename: 'OrgUpdateDefaultRepositoryPermissionAuditEntry', id: string }
    | { __typename: 'OrgUpdateMemberAuditEntry', id: string }
    | { __typename: 'OrgUpdateMemberRepositoryCreationPermissionAuditEntry', id: string }
    | { __typename: 'OrgUpdateMemberRepositoryInvitationPermissionAuditEntry', id: string }
    | { __typename: 'Organization', id: string }
    | { __typename: 'OrganizationIdentityProvider', id: string }
    | { __typename: 'OrganizationInvitation', id: string }
    | { __typename: 'OrganizationMigration', id: string }
    | { __typename: 'Package', id: string }
    | { __typename: 'PackageFile', id: string }
    | { __typename: 'PackageTag', id: string }
    | { __typename: 'PackageVersion', id: string }
    | { __typename: 'ParentIssueAddedEvent', id: string }
    | { __typename: 'ParentIssueRemovedEvent', id: string }
    | { __typename: 'PendingAssigneeSuggestion', id: string }
    | { __typename: 'PendingCloseSuggestion', id: string }
    | { __typename: 'PendingFieldSuggestion', id: string }
    | { __typename: 'PendingLabelSuggestion', id: string }
    | { __typename: 'PendingTypeSuggestion', id: string }
    | { __typename: 'PinnedDiscussion', id: string }
    | { __typename: 'PinnedEnvironment', id: string }
    | { __typename: 'PinnedEvent', id: string }
    | { __typename: 'PinnedIssue', id: string }
    | { __typename: 'PinnedIssueComment', id: string }
    | { __typename: 'PrivateRepositoryForkingDisableAuditEntry', id: string }
    | { __typename: 'PrivateRepositoryForkingEnableAuditEntry', id: string }
    | { __typename: 'Project', id: string }
    | { __typename: 'ProjectCard', id: string }
    | { __typename: 'ProjectColumn', id: string }
    | { __typename: 'ProjectV2', id: string }
    | { __typename: 'ProjectV2Field', id: string }
    | { __typename: 'ProjectV2Item', id: string }
    | { __typename: 'ProjectV2ItemFieldDateValue', id: string }
    | { __typename: 'ProjectV2ItemFieldIterationValue', id: string }
    | { __typename: 'ProjectV2ItemFieldMultiSelectValue', id: string }
    | { __typename: 'ProjectV2ItemFieldNumberValue', id: string }
    | { __typename: 'ProjectV2ItemFieldSingleSelectValue', id: string }
    | { __typename: 'ProjectV2ItemFieldTextValue', id: string }
    | { __typename: 'ProjectV2ItemStatusChangedEvent', id: string }
    | { __typename: 'ProjectV2IterationField', id: string }
    | { __typename: 'ProjectV2MultiSelectField', id: string }
    | { __typename: 'ProjectV2SingleSelectField', id: string }
    | { __typename: 'ProjectV2StatusUpdate', id: string }
    | { __typename: 'ProjectV2View', id: string }
    | { __typename: 'ProjectV2Workflow', id: string }
    | { __typename: 'PublicKey', id: string }
    | { __typename: 'PullRequest', id: string }
    | { __typename: 'PullRequestCommit', id: string }
    | { __typename: 'PullRequestCommitCommentThread', id: string }
    | { __typename: 'PullRequestReview', id: string }
    | { __typename: 'PullRequestReviewComment', id: string }
    | { __typename: 'PullRequestReviewThread', id: string, path: string, subjectType: PullRequestReviewThreadSubjectType, diffSide: DiffSide, startDiffSide: DiffSide | null, line: number | null, startLine: number | null, originalLine: number | null, originalStartLine: number | null, isOutdated: boolean, isResolved: boolean, viewerCanReply: boolean, viewerCanResolve: boolean, viewerCanUnresolve: boolean }
    | { __typename: 'PullRequestStack', id: string }
    | { __typename: 'PullRequestStackEntry', id: string }
    | { __typename: 'PullRequestThread', id: string }
    | { __typename: 'Push', id: string }
    | { __typename: 'PushAllowance', id: string }
    | { __typename: 'Query', id: string }
    | { __typename: 'Reaction', id: string }
    | { __typename: 'ReadyForReviewEvent', id: string }
    | { __typename: 'Ref', id: string }
    | { __typename: 'ReferencedEvent', id: string }
    | { __typename: 'Release', id: string }
    | { __typename: 'ReleaseAsset', id: string }
    | { __typename: 'RemovedFromMergeQueueEvent', id: string }
    | { __typename: 'RemovedFromProjectEvent', id: string }
    | { __typename: 'RemovedFromProjectV2Event', id: string }
    | { __typename: 'RemovedFromStackEvent', id: string }
    | { __typename: 'RenamedTitleEvent', id: string }
    | { __typename: 'ReopenedEvent', id: string }
    | { __typename: 'RepoAccessAuditEntry', id: string }
    | { __typename: 'RepoAddMemberAuditEntry', id: string }
    | { __typename: 'RepoAddTopicAuditEntry', id: string }
    | { __typename: 'RepoArchivedAuditEntry', id: string }
    | { __typename: 'RepoChangeMergeSettingAuditEntry', id: string }
    | { __typename: 'RepoConfigDisableAnonymousGitAccessAuditEntry', id: string }
    | { __typename: 'RepoConfigDisableCollaboratorsOnlyAuditEntry', id: string }
    | { __typename: 'RepoConfigDisableContributorsOnlyAuditEntry', id: string }
    | { __typename: 'RepoConfigDisableSockpuppetDisallowedAuditEntry', id: string }
    | { __typename: 'RepoConfigEnableAnonymousGitAccessAuditEntry', id: string }
    | { __typename: 'RepoConfigEnableCollaboratorsOnlyAuditEntry', id: string }
    | { __typename: 'RepoConfigEnableContributorsOnlyAuditEntry', id: string }
    | { __typename: 'RepoConfigEnableSockpuppetDisallowedAuditEntry', id: string }
    | { __typename: 'RepoConfigLockAnonymousGitAccessAuditEntry', id: string }
    | { __typename: 'RepoConfigUnlockAnonymousGitAccessAuditEntry', id: string }
    | { __typename: 'RepoCreateAuditEntry', id: string }
    | { __typename: 'RepoDestroyAuditEntry', id: string }
    | { __typename: 'RepoRemoveMemberAuditEntry', id: string }
    | { __typename: 'RepoRemoveTopicAuditEntry', id: string }
    | { __typename: 'Repository', id: string }
    | { __typename: 'RepositoryCustomProperty', id: string }
    | { __typename: 'RepositoryInvitation', id: string }
    | { __typename: 'RepositoryMigration', id: string }
    | { __typename: 'RepositoryRule', id: string }
    | { __typename: 'RepositoryRuleset', id: string }
    | { __typename: 'RepositoryRulesetBypassActor', id: string }
    | { __typename: 'RepositoryTopic', id: string }
    | { __typename: 'RepositoryVisibilityChangeDisableAuditEntry', id: string }
    | { __typename: 'RepositoryVisibilityChangeEnableAuditEntry', id: string }
    | { __typename: 'RepositoryVulnerabilityAlert', id: string }
    | { __typename: 'ReviewDismissalAllowance', id: string }
    | { __typename: 'ReviewDismissedEvent', id: string }
    | { __typename: 'ReviewRequest', id: string }
    | { __typename: 'ReviewRequestRemovedEvent', id: string }
    | { __typename: 'ReviewRequestedEvent', id: string }
    | { __typename: 'SavedReply', id: string }
    | { __typename: 'SecurityAdvisory', id: string }
    | { __typename: 'SponsorsActivity', id: string }
    | { __typename: 'SponsorsListing', id: string }
    | { __typename: 'SponsorsListingFeaturedItem', id: string }
    | { __typename: 'SponsorsTier', id: string }
    | { __typename: 'Sponsorship', id: string }
    | { __typename: 'SponsorshipNewsletter', id: string }
    | { __typename: 'Status', id: string }
    | { __typename: 'StatusCheckRollup', id: string }
    | { __typename: 'StatusContext', id: string }
    | { __typename: 'SubIssueAddedEvent', id: string }
    | { __typename: 'SubIssueRemovedEvent', id: string }
    | { __typename: 'SubscribedEvent', id: string }
    | { __typename: 'Tag', id: string }
    | { __typename: 'Team', id: string }
    | { __typename: 'TeamAddMemberAuditEntry', id: string }
    | { __typename: 'TeamAddRepositoryAuditEntry', id: string }
    | { __typename: 'TeamChangeParentTeamAuditEntry', id: string }
    | { __typename: 'TeamRemoveMemberAuditEntry', id: string }
    | { __typename: 'TeamRemoveRepositoryAuditEntry', id: string }
    | { __typename: 'Topic', id: string }
    | { __typename: 'TransferredEvent', id: string }
    | { __typename: 'Tree', id: string }
    | { __typename: 'UnassignedEvent', id: string }
    | { __typename: 'UnlabeledEvent', id: string }
    | { __typename: 'UnlockedEvent', id: string }
    | { __typename: 'UnmarkedAsDuplicateEvent', id: string }
    | { __typename: 'UnpinnedEvent', id: string }
    | { __typename: 'UnsubscribedEvent', id: string }
    | { __typename: 'User', id: string }
    | { __typename: 'UserBlockedEvent', id: string }
    | { __typename: 'UserContentEdit', id: string }
    | { __typename: 'UserList', id: string }
    | { __typename: 'UserNamespaceRepository', id: string }
    | { __typename: 'UserStatus', id: string }
    | { __typename: 'VerifiableDomain', id: string }
    | { __typename: 'Workflow', id: string }
    | { __typename: 'WorkflowRun', id: string }
    | { __typename: 'WorkflowRunFile', id: string }
   | null> };

export type YourReviewsQueryVariables = Exact<{
  owner: string;
  name: string;
  number: number;
  login: string;
}>;


export type YourReviewsQuery = { rateLimit: { cost: number, limit: number, remaining: number, used: number, resetAt: string } | null, repository: { pullRequest: { reviews: { nodes: Array<{ id: string, state: PullRequestReviewState, body: string, submittedAt: string | null, commit: { oid: string } | null } | null> | null } | null } | null } | null };

export type YourVerdictsQueryVariables = Exact<{
  owner: string;
  name: string;
  number: number;
  login: string;
}>;


export type YourVerdictsQuery = { rateLimit: { cost: number, limit: number, remaining: number, used: number, resetAt: string } | null, repository: { pullRequest: { reviews: { nodes: Array<{ id: string, state: PullRequestReviewState } | null> | null } | null } | null } | null };

export class TypedDocumentString<TResult, TVariables>
  extends String
  implements DocumentTypeDecoration<TResult, TVariables>
{
  __apiType?: NonNullable<DocumentTypeDecoration<TResult, TVariables>['__apiType']>;
  private value: string;
  public __meta__?: Record<string, any> | undefined;

  constructor(value: string, __meta__?: Record<string, any> | undefined) {
    super(value);
    this.value = value;
    this.__meta__ = __meta__;
  }

  override toString(): string & DocumentTypeDecoration<TResult, TVariables> {
    return this.value;
  }
}
export const BaseRulesFragmentDoc = new TypedDocumentString(`
    fragment BaseRules on Ref {
  refUpdateRule {
    requiredApprovingReviewCount
    requiredStatusCheckContexts
    requiresCodeOwnerReviews
    requiresConversationResolution
    requiresLinearHistory
    requiresSignatures
    viewerCanPush
  }
  branchProtectionRule {
    requiresApprovingReviews
    requiredApprovingReviewCount
    requiresCodeOwnerReviews
    dismissesStaleReviews
    requireLastPushApproval
    requiresConversationResolution
    requiresStatusChecks
    requiresStrictStatusChecks
    requiredStatusChecks {
      context
      app {
        databaseId
      }
    }
    requiresLinearHistory
    requiresCommitSignatures
    requiresDeployments
    lockBranch
  }
}
    `, {"fragmentName":"BaseRules"}) as unknown as TypedDocumentString<BaseRulesFragment, unknown>;
export const MergeCheckFragmentDoc = new TypedDocumentString(`
    fragment MergeCheck on StatusCheckRollupContext {
  __typename
  ... on CheckRun {
    name
    status
    conclusion
    detailsUrl
    url
    isRequired(pullRequestNumber: $number)
  }
  ... on StatusContext {
    context
    state
    targetUrl
    isRequired(pullRequestNumber: $number)
  }
}
    `, {"fragmentName":"MergeCheck"}) as unknown as TypedDocumentString<MergeCheckFragment, unknown>;
export const MergedPullRequestFieldsFragmentDoc = new TypedDocumentString(`
    fragment MergedPullRequestFields on PullRequest {
  number
  createdAt
  baseRefName
  baseRef {
    target {
      __typename
      oid
    }
    refUpdateRule {
      pattern
    }
  }
  headRefName
  headRefOid
  isCrossRepository
  commits(last: 20) {
    nodes {
      commit {
        oid
      }
    }
  }
  mergeCommit {
    oid
    parents(first: 2) {
      nodes {
        oid
      }
    }
  }
  stackEntry {
    position
    stack {
      number
    }
  }
}
    `, {"fragmentName":"MergedPullRequestFields"}) as unknown as TypedDocumentString<MergedPullRequestFieldsFragment, unknown>;
export const QueueCheckFragmentDoc = new TypedDocumentString(`
    fragment QueueCheck on StatusCheckRollupContext {
  __typename
  ... on CheckRun {
    name
    status
    conclusion
    detailsUrl
    url
  }
  ... on StatusContext {
    context
    state
    targetUrl
  }
}
    `, {"fragmentName":"QueueCheck"}) as unknown as TypedDocumentString<QueueCheckFragment, unknown>;
export const ReviewCommentFragmentDoc = new TypedDocumentString(`
    fragment ReviewComment on PullRequestReviewComment {
  id
  author {
    __typename
    login
  }
  body
  state
  createdAt
  url
  isMinimized
  minimizedReason
  viewerCanUpdate
  viewerCanDelete
  commit {
    oid
  }
  originalCommit {
    oid
  }
  pullRequestReview {
    id
  }
}
    `, {"fragmentName":"ReviewComment"}) as unknown as TypedDocumentString<ReviewCommentFragment, unknown>;
export const ThreadFieldsFragmentDoc = new TypedDocumentString(`
    fragment ThreadFields on PullRequestReviewThread {
  id
  path
  subjectType
  diffSide
  startDiffSide
  line
  startLine
  originalLine
  originalStartLine
  isOutdated
  isResolved
  viewerCanReply
  viewerCanResolve
  viewerCanUnresolve
}
    `, {"fragmentName":"ThreadFields"}) as unknown as TypedDocumentString<ThreadFieldsFragment, unknown>;
export const CommentItemFragmentDoc = new TypedDocumentString(`
    fragment CommentItem on IssueComment {
  id
  author {
    __typename
    login
  }
  body
  createdAt
  lastEditedAt
  url
  isMinimized
  minimizedReason
  viewerCanUpdate
  viewerCanDelete
}
    `, {"fragmentName":"CommentItem"}) as unknown as TypedDocumentString<CommentItemFragment, unknown>;
export const ReviewItemFragmentDoc = new TypedDocumentString(`
    fragment ReviewItem on PullRequestReview {
  id
  author {
    __typename
    login
  }
  body
  state
  createdAt
  submittedAt
  lastEditedAt
  url
  isMinimized
  commit {
    oid
  }
  comments {
    totalCount
  }
}
    `, {"fragmentName":"ReviewItem"}) as unknown as TypedDocumentString<ReviewItemFragment, unknown>;
export const ReviewRepliesFragmentDoc = new TypedDocumentString(`
    fragment ReviewReplies on PullRequestReview {
  replies: comments(first: 100) {
    nodes {
      replyTo {
        id
      }
    }
  }
}
    `, {"fragmentName":"ReviewReplies"}) as unknown as TypedDocumentString<ReviewRepliesFragment, unknown>;
export const OpenPullRequestFieldsFragmentDoc = new TypedDocumentString(`
    fragment OpenPullRequestFields on PullRequest {
  id
  number
  title
  isDraft
  createdAt
  author {
    __typename
    login
  }
  baseRefName
  baseRef {
    target {
      __typename
      oid
    }
    refUpdateRule {
      pattern
    }
  }
  headRefName
  headRefOid
  headRef {
    refUpdateRule {
      pattern
    }
  }
  isCrossRepository
  commits(last: 20) {
    totalCount
    nodes {
      commit {
        id
        oid
      }
    }
  }
  stackEntry {
    position
    stack {
      number
      size
      baseRefName
    }
  }
}
    `, {"fragmentName":"OpenPullRequestFields"}) as unknown as TypedDocumentString<OpenPullRequestFieldsFragment, unknown>;
export const OpenPullRequestPageFragmentDoc = new TypedDocumentString(`
    fragment OpenPullRequestPage on PullRequestConnection {
  pageInfo {
    hasNextPage
    endCursor
  }
  nodes {
    ...OpenPullRequestFields
  }
}
    fragment OpenPullRequestFields on PullRequest {
  id
  number
  title
  isDraft
  createdAt
  author {
    __typename
    login
  }
  baseRefName
  baseRef {
    target {
      __typename
      oid
    }
    refUpdateRule {
      pattern
    }
  }
  headRefName
  headRefOid
  headRef {
    refUpdateRule {
      pattern
    }
  }
  isCrossRepository
  commits(last: 20) {
    totalCount
    nodes {
      commit {
        id
        oid
      }
    }
  }
  stackEntry {
    position
    stack {
      number
      size
      baseRefName
    }
  }
}`, {"fragmentName":"OpenPullRequestPage"}) as unknown as TypedDocumentString<OpenPullRequestPageFragment, unknown>;
export const MergeCommitFieldsFragmentDoc = new TypedDocumentString(`
    fragment MergeCommitFields on Commit {
  oid
  parents(first: 2) {
    nodes {
      oid
    }
  }
}
    `, {"fragmentName":"MergeCommitFields"}) as unknown as TypedDocumentString<MergeCommitFieldsFragment, unknown>;
export const RecordedPullRequestFragmentDoc = new TypedDocumentString(`
    fragment RecordedPullRequest on PullRequest {
  id
  number
  state
  isDraft
  title
  author {
    __typename
    login
  }
  createdAt
  mergedAt
  closedAt
  baseRefName
  baseRefOid
  baseRef {
    refUpdateRule {
      pattern
    }
  }
  headRefName
  headRefOid
  isCrossRepository
  mergeCommit {
    oid
    parents(first: 2) {
      nodes {
        oid
      }
    }
  }
  commits(last: 20) {
    nodes {
      commit {
        oid
      }
    }
  }
  moves: timelineItems(
    itemTypes: [AUTOMATIC_BASE_CHANGE_SUCCEEDED_EVENT, BASE_REF_CHANGED_EVENT, HEAD_REF_DELETED_EVENT]
    last: 20
  ) {
    nodes {
      __typename
      ... on AutomaticBaseChangeSucceededEvent {
        createdAt
        oldBase
        newBase
      }
      ... on BaseRefChangedEvent {
        createdAt
        previousRefName
        currentRefName
      }
      ... on HeadRefDeletedEvent {
        createdAt
      }
    }
  }
  stackEntry {
    position
    stack {
      number
    }
  }
}
    `, {"fragmentName":"RecordedPullRequest"}) as unknown as TypedDocumentString<RecordedPullRequestFragment, unknown>;
export const RecordedParentsFragmentDoc = new TypedDocumentString(`
    fragment RecordedParents on PullRequest {
  commits(last: 20) {
    nodes {
      commit {
        oid
        parents(first: 2) {
          nodes {
            oid
          }
        }
      }
    }
  }
}
    `, {"fragmentName":"RecordedParents"}) as unknown as TypedDocumentString<RecordedParentsFragment, unknown>;
export const AddCommentDocument = new TypedDocumentString(`
    mutation AddComment($subjectId: ID!, $body: String!) {
  addComment(input: {subjectId: $subjectId, body: $body}) {
    commentEdge {
      node {
        id
      }
    }
    now: commentEdge {
      node {
        ...CommentItem
      }
    }
  }
}
    fragment CommentItem on IssueComment {
  id
  author {
    __typename
    login
  }
  body
  createdAt
  lastEditedAt
  url
  isMinimized
  minimizedReason
  viewerCanUpdate
  viewerCanDelete
}`) as unknown as TypedDocumentString<AddCommentMutation, AddCommentMutationVariables>;
export const AddPullRequestReviewDocument = new TypedDocumentString(`
    mutation AddPullRequestReview($pullRequestId: ID!, $commitOID: GitObjectID!, $event: PullRequestReviewEvent, $body: String, $threads: [DraftPullRequestReviewThread!]) {
  addPullRequestReview(
    input: {pullRequestId: $pullRequestId, commitOID: $commitOID, event: $event, body: $body, threads: $threads}
  ) {
    pullRequestReview {
      id
      state
      comments(first: 1) {
        nodes {
          id
        }
      }
    }
    now: pullRequestReview {
      ...ReviewItem
      pullRequest {
        reviewThreads(last: 3) {
          nodes {
            ...ThreadFields
            comments(first: 1) {
              totalCount
              pageInfo {
                hasNextPage
                endCursor
              }
              nodes {
                ...ReviewComment
              }
            }
          }
        }
      }
    }
  }
}
    fragment ReviewComment on PullRequestReviewComment {
  id
  author {
    __typename
    login
  }
  body
  state
  createdAt
  url
  isMinimized
  minimizedReason
  viewerCanUpdate
  viewerCanDelete
  commit {
    oid
  }
  originalCommit {
    oid
  }
  pullRequestReview {
    id
  }
}
fragment ThreadFields on PullRequestReviewThread {
  id
  path
  subjectType
  diffSide
  startDiffSide
  line
  startLine
  originalLine
  originalStartLine
  isOutdated
  isResolved
  viewerCanReply
  viewerCanResolve
  viewerCanUnresolve
}
fragment ReviewItem on PullRequestReview {
  id
  author {
    __typename
    login
  }
  body
  state
  createdAt
  submittedAt
  lastEditedAt
  url
  isMinimized
  commit {
    oid
  }
  comments {
    totalCount
  }
}`) as unknown as TypedDocumentString<AddPullRequestReviewMutation, AddPullRequestReviewMutationVariables>;
export const AddPullRequestReviewThreadDocument = new TypedDocumentString(`
    mutation AddPullRequestReviewThread($pullRequestReviewId: ID!, $path: String!, $body: String!, $subjectType: PullRequestReviewThreadSubjectType!, $line: Int, $side: DiffSide, $startLine: Int, $startSide: DiffSide) {
  addPullRequestReviewThread(
    input: {pullRequestReviewId: $pullRequestReviewId, path: $path, body: $body, subjectType: $subjectType, line: $line, side: $side, startLine: $startLine, startSide: $startSide}
  ) {
    thread {
      id
      comments(first: 1) {
        nodes {
          id
          commit {
            oid
          }
          pullRequestReview {
            id
          }
        }
      }
    }
    now: thread {
      ...ThreadFields
      comments(first: 1) {
        totalCount
        pageInfo {
          hasNextPage
          endCursor
        }
        nodes {
          ...ReviewComment
          review: pullRequestReview {
            ...ReviewItem
          }
        }
      }
    }
  }
}
    fragment ReviewComment on PullRequestReviewComment {
  id
  author {
    __typename
    login
  }
  body
  state
  createdAt
  url
  isMinimized
  minimizedReason
  viewerCanUpdate
  viewerCanDelete
  commit {
    oid
  }
  originalCommit {
    oid
  }
  pullRequestReview {
    id
  }
}
fragment ThreadFields on PullRequestReviewThread {
  id
  path
  subjectType
  diffSide
  startDiffSide
  line
  startLine
  originalLine
  originalStartLine
  isOutdated
  isResolved
  viewerCanReply
  viewerCanResolve
  viewerCanUnresolve
}
fragment ReviewItem on PullRequestReview {
  id
  author {
    __typename
    login
  }
  body
  state
  createdAt
  submittedAt
  lastEditedAt
  url
  isMinimized
  commit {
    oid
  }
  comments {
    totalCount
  }
}`) as unknown as TypedDocumentString<AddPullRequestReviewThreadMutation, AddPullRequestReviewThreadMutationVariables>;
export const AddPullRequestReviewThreadReplyDocument = new TypedDocumentString(`
    mutation AddPullRequestReviewThreadReply($pullRequestReviewThreadId: ID!, $body: String!, $pullRequestReviewId: ID) {
  addPullRequestReviewThreadReply(
    input: {pullRequestReviewThreadId: $pullRequestReviewThreadId, body: $body, pullRequestReviewId: $pullRequestReviewId}
  ) {
    comment {
      id
      state
      pullRequestReview {
        id
        state
      }
    }
    now: comment {
      ...ReviewComment
      review: pullRequestReview {
        ...ReviewItem
      }
    }
  }
}
    fragment ReviewComment on PullRequestReviewComment {
  id
  author {
    __typename
    login
  }
  body
  state
  createdAt
  url
  isMinimized
  minimizedReason
  viewerCanUpdate
  viewerCanDelete
  commit {
    oid
  }
  originalCommit {
    oid
  }
  pullRequestReview {
    id
  }
}
fragment ReviewItem on PullRequestReview {
  id
  author {
    __typename
    login
  }
  body
  state
  createdAt
  submittedAt
  lastEditedAt
  url
  isMinimized
  commit {
    oid
  }
  comments {
    totalCount
  }
}`) as unknown as TypedDocumentString<AddPullRequestReviewThreadReplyMutation, AddPullRequestReviewThreadReplyMutationVariables>;
export const BranchProtectionDocument = new TypedDocumentString(`
    query BranchProtection($owner: String!, $name: String!, $qualified: String!, $branch: String!) {
  rateLimit {
    cost
    limit
    remaining
    used
    resetAt
  }
  repository(owner: $owner, name: $name) {
    ref(qualifiedName: $qualified) {
      name
      ...BaseRules
    }
    mergeQueue(branch: $branch) {
      configuration {
        mergeMethod
      }
    }
  }
}
    fragment BaseRules on Ref {
  refUpdateRule {
    requiredApprovingReviewCount
    requiredStatusCheckContexts
    requiresCodeOwnerReviews
    requiresConversationResolution
    requiresLinearHistory
    requiresSignatures
    viewerCanPush
  }
  branchProtectionRule {
    requiresApprovingReviews
    requiredApprovingReviewCount
    requiresCodeOwnerReviews
    dismissesStaleReviews
    requireLastPushApproval
    requiresConversationResolution
    requiresStatusChecks
    requiresStrictStatusChecks
    requiredStatusChecks {
      context
      app {
        databaseId
      }
    }
    requiresLinearHistory
    requiresCommitSignatures
    requiresDeployments
    lockBranch
  }
}`) as unknown as TypedDocumentString<BranchProtectionQuery, BranchProtectionQueryVariables>;
export const CommitHoldersDocument = new TypedDocumentString(`
    query CommitHolders($owner: String!, $name: String!, $ids: [ID!]!, $after: String) {
  rateLimit {
    cost
    limit
    remaining
    used
    resetAt
  }
  repository(owner: $owner, name: $name) {
    id
  }
  nodes(ids: $ids) {
    __typename
    ... on Commit {
      id
      oid
      associatedPullRequests(first: 20, after: $after) {
        pageInfo {
          hasNextPage
          endCursor
        }
        nodes {
          id
          number
          state
          headRefOid
          mergeCommit {
            oid
          }
          baseRefName
          isCrossRepository
          headRef {
            name
          }
          repository {
            id
          }
        }
      }
    }
  }
}
    `) as unknown as TypedDocumentString<CommitHoldersQuery, CommitHoldersQueryVariables>;
export const DeleteIssueCommentDocument = new TypedDocumentString(`
    mutation DeleteIssueComment($id: ID!) {
  deleteIssueComment(input: {id: $id}) {
    clientMutationId
  }
}
    `) as unknown as TypedDocumentString<DeleteIssueCommentMutation, DeleteIssueCommentMutationVariables>;
export const DeletePullRequestReviewDocument = new TypedDocumentString(`
    mutation DeletePullRequestReview($pullRequestReviewId: ID!) {
  deletePullRequestReview(input: {pullRequestReviewId: $pullRequestReviewId}) {
    pullRequestReview {
      id
    }
  }
}
    `) as unknown as TypedDocumentString<DeletePullRequestReviewMutation, DeletePullRequestReviewMutationVariables>;
export const DeletePullRequestReviewCommentDocument = new TypedDocumentString(`
    mutation DeletePullRequestReviewComment($id: ID!) {
  deletePullRequestReviewComment(input: {id: $id}) {
    pullRequestReview {
      id
    }
    now: pullRequestReview {
      ...ReviewItem
      ...ReviewReplies
    }
  }
}
    fragment ReviewItem on PullRequestReview {
  id
  author {
    __typename
    login
  }
  body
  state
  createdAt
  submittedAt
  lastEditedAt
  url
  isMinimized
  commit {
    oid
  }
  comments {
    totalCount
  }
}
fragment ReviewReplies on PullRequestReview {
  replies: comments(first: 100) {
    nodes {
      replyTo {
        id
      }
    }
  }
}`) as unknown as TypedDocumentString<DeletePullRequestReviewCommentMutation, DeletePullRequestReviewCommentMutationVariables>;
export const DequeuePullRequestDocument = new TypedDocumentString(`
    mutation DequeuePullRequest($id: ID!) {
  dequeuePullRequest(input: {id: $id}) {
    mergeQueueEntry {
      id
      position
      state
      jump
      solo
      enqueuedAt
      estimatedTimeToMerge
      headCommit {
        oid
      }
      pullRequest {
        number
      }
    }
  }
}
    `) as unknown as TypedDocumentString<DequeuePullRequestMutation, DequeuePullRequestMutationVariables>;
export const DisablePullRequestAutoMergeDocument = new TypedDocumentString(`
    mutation DisablePullRequestAutoMerge($pullRequestId: ID!) {
  disablePullRequestAutoMerge(input: {pullRequestId: $pullRequestId}) {
    pullRequest {
      number
      headRefOid
      state
      isInMergeQueue
      autoMergeRequest {
        mergeMethod
        enabledAt
        enabledBy {
          __typename
          login
        }
        commitHeadline
        commitBody
      }
    }
  }
}
    `) as unknown as TypedDocumentString<DisablePullRequestAutoMergeMutation, DisablePullRequestAutoMergeMutationVariables>;
export const EnablePullRequestAutoMergeDocument = new TypedDocumentString(`
    mutation EnablePullRequestAutoMerge($pullRequestId: ID!, $mergeMethod: PullRequestMergeMethod!, $expectedHeadOid: GitObjectID!, $commitHeadline: String, $commitBody: String) {
  enablePullRequestAutoMerge(
    input: {pullRequestId: $pullRequestId, mergeMethod: $mergeMethod, expectedHeadOid: $expectedHeadOid, commitHeadline: $commitHeadline, commitBody: $commitBody}
  ) {
    pullRequest {
      number
      headRefOid
      state
      isInMergeQueue
      autoMergeRequest {
        mergeMethod
        enabledAt
        enabledBy {
          __typename
          login
        }
        commitHeadline
        commitBody
      }
    }
  }
}
    `) as unknown as TypedDocumentString<EnablePullRequestAutoMergeMutation, EnablePullRequestAutoMergeMutationVariables>;
export const EnqueuePullRequestDocument = new TypedDocumentString(`
    mutation EnqueuePullRequest($pullRequestId: ID!, $expectedHeadOid: GitObjectID!, $jump: Boolean!) {
  enqueuePullRequest(
    input: {pullRequestId: $pullRequestId, expectedHeadOid: $expectedHeadOid, jump: $jump}
  ) {
    mergeQueueEntry {
      id
      position
      state
      jump
      solo
      enqueuedAt
      estimatedTimeToMerge
      headCommit {
        oid
      }
      pullRequest {
        number
      }
    }
  }
}
    `) as unknown as TypedDocumentString<EnqueuePullRequestMutation, EnqueuePullRequestMutationVariables>;
export const MarkFileAsViewedDocument = new TypedDocumentString(`
    mutation MarkFileAsViewed($pullRequestId: ID!, $path: String!) {
  markFileAsViewed(input: {pullRequestId: $pullRequestId, path: $path}) {
    pullRequest {
      id
    }
  }
}
    `) as unknown as TypedDocumentString<MarkFileAsViewedMutation, MarkFileAsViewedMutationVariables>;
export const MergeChecksDocument = new TypedDocumentString(`
    query MergeChecks($owner: String!, $name: String!, $number: Int!, $after: String!) {
  rateLimit {
    cost
    limit
    remaining
    used
    resetAt
  }
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      headRefOid
      statusCheckRollup {
        contexts(first: 100, after: $after) {
          pageInfo {
            hasNextPage
            endCursor
          }
          nodes {
            ...MergeCheck
          }
        }
      }
    }
  }
}
    fragment MergeCheck on StatusCheckRollupContext {
  __typename
  ... on CheckRun {
    name
    status
    conclusion
    detailsUrl
    url
    isRequired(pullRequestNumber: $number)
  }
  ... on StatusContext {
    context
    state
    targetUrl
    isRequired(pullRequestNumber: $number)
  }
}`) as unknown as TypedDocumentString<MergeChecksQuery, MergeChecksQueryVariables>;
export const MergeQueueDocument = new TypedDocumentString(`
    query MergeQueue($owner: String!, $name: String!, $branch: String!) {
  rateLimit {
    cost
    limit
    remaining
    used
    resetAt
  }
  repository(owner: $owner, name: $name) {
    mergeQueue(branch: $branch) {
      id
      url
      nextEntryEstimatedTimeToMerge
      configuration {
        mergeMethod
        mergingStrategy
        checkResponseTimeout
        maximumEntriesToBuild
        maximumEntriesToMerge
        minimumEntriesToMerge
        minimumEntriesToMergeWaitTime
      }
      entries(first: 100) {
        totalCount
        nodes {
          id
          position
          state
          enqueuedAt
          estimatedTimeToMerge
          jump
          solo
          enqueuer {
            __typename
            login
          }
          baseCommit {
            oid
          }
          headCommit {
            oid
          }
          pullRequest {
            id
            number
            title
            url
            headRefOid
            viewerDidAuthor
            author {
              __typename
              login
            }
          }
        }
      }
    }
  }
}
    `) as unknown as TypedDocumentString<MergeQueueQuery, MergeQueueQueryVariables>;
export const MergeSnapshotDocument = new TypedDocumentString(`
    query MergeSnapshot($owner: String!, $name: String!, $number: Int!, $login: String!) {
  rateLimit {
    cost
    limit
    remaining
    used
    resetAt
  }
  repository(owner: $owner, name: $name) {
    isArchived
    viewerPermission
    mergeCommitAllowed
    squashMergeAllowed
    rebaseMergeAllowed
    viewerDefaultMergeMethod
    squashMergeCommitTitle
    squashMergeCommitMessage
    pullRequest(number: $number) {
      url
      state
      isDraft
      locked
      mergeable
      mergeStateStatus
      reviewDecision
      headRefOid
      baseRefName
      author {
        __typename
        login
      }
      viewerDidAuthor
      viewerCanMergeAsAdmin
      viewerCanEnableAutoMerge
      viewerCanDisableAutoMerge
      baseRef {
        target {
          __typename
          oid
        }
        ...BaseRules
      }
      stackEntry {
        position
        stack {
          number
          baseRefName
          entries(first: 1) {
            nodes {
              pullRequest {
                baseRefName
                baseRef {
                  ...BaseRules
                }
                isMergeQueueEnabled
                mergeQueue {
                  configuration {
                    mergeMethod
                  }
                }
              }
            }
          }
        }
      }
      isMergeQueueEnabled
      isInMergeQueue
      mergeQueueEntry {
        position
      }
      mergeQueue {
        configuration {
          mergeMethod
        }
      }
      autoMergeRequest {
        mergeMethod
        enabledBy {
          __typename
          login
        }
      }
      latestOpinionatedReviews(first: 50) {
        totalCount
        nodes {
          author {
            __typename
            login
          }
          state
          commit {
            oid
          }
          authorCanPushToRepository
          onBehalfOf(first: 10) {
            totalCount
            nodes {
              combinedSlug
            }
          }
        }
      }
      reviewRequests(first: 25) {
        totalCount
        nodes {
          asCodeOwner
          requestedReviewer {
            __typename
            ... on User {
              login
            }
            ... on Bot {
              login
            }
            ... on Mannequin {
              login
            }
            ... on Team {
              combinedSlug
              members(query: $login, first: 100) {
                nodes {
                  login
                }
              }
            }
          }
        }
      }
      viewerPendingReview: reviews(states: [PENDING], author: $login, first: 1) {
        nodes {
          id
          commit {
            oid
          }
          comments {
            totalCount
          }
        }
      }
      reviewThreads(first: 100) {
        totalCount
        nodes {
          isResolved
        }
      }
      statusCheckRollup {
        contexts(first: 100) {
          totalCount
          checkRunCountsByState {
            state
            count
          }
          statusContextCountsByState {
            state
            count
          }
          pageInfo {
            hasNextPage
            endCursor
          }
          nodes {
            ...MergeCheck
          }
        }
      }
      commits(last: 1) {
        nodes {
          commit {
            oid
            checkSuites(first: 100) {
              totalCount
              nodes {
                status
                app {
                  databaseId
                }
                workflowRun {
                  databaseId
                }
              }
            }
          }
        }
      }
    }
  }
}
    fragment BaseRules on Ref {
  refUpdateRule {
    requiredApprovingReviewCount
    requiredStatusCheckContexts
    requiresCodeOwnerReviews
    requiresConversationResolution
    requiresLinearHistory
    requiresSignatures
    viewerCanPush
  }
  branchProtectionRule {
    requiresApprovingReviews
    requiredApprovingReviewCount
    requiresCodeOwnerReviews
    dismissesStaleReviews
    requireLastPushApproval
    requiresConversationResolution
    requiresStatusChecks
    requiresStrictStatusChecks
    requiredStatusChecks {
      context
      app {
        databaseId
      }
    }
    requiresLinearHistory
    requiresCommitSignatures
    requiresDeployments
    lockBranch
  }
}
fragment MergeCheck on StatusCheckRollupContext {
  __typename
  ... on CheckRun {
    name
    status
    conclusion
    detailsUrl
    url
    isRequired(pullRequestNumber: $number)
  }
  ... on StatusContext {
    context
    state
    targetUrl
    isRequired(pullRequestNumber: $number)
  }
}`) as unknown as TypedDocumentString<MergeSnapshotQuery, MergeSnapshotQueryVariables>;
export const MergeTextDocument = new TypedDocumentString(`
    query MergeText($owner: String!, $name: String!, $number: Int!) {
  rateLimit {
    cost
    limit
    remaining
    used
    resetAt
  }
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      headRefOid
      squashTitle: viewerMergeHeadlineText(mergeType: SQUASH)
      squashMessage: viewerMergeBodyText(mergeType: SQUASH)
    }
  }
}
    `) as unknown as TypedDocumentString<MergeTextQuery, MergeTextQueryVariables>;
export const MergedPullRequestsDocument = new TypedDocumentString(`
    query MergedPullRequests($owner: String!, $name: String!, $b0: String!, $b1: String!, $b2: String!, $b3: String!, $b4: String!, $b5: String!, $b6: String!, $b7: String!, $b8: String!, $b9: String!, $first: Int!) {
  rateLimit {
    cost
    limit
    remaining
    used
    resetAt
  }
  repository(owner: $owner, name: $name) {
    b0: pullRequests(
      states: [MERGED]
      headRefName: $b0
      orderBy: {field: CREATED_AT, direction: DESC}
      first: $first
    ) {
      nodes {
        ...MergedPullRequestFields
      }
    }
    b1: pullRequests(
      states: [MERGED]
      headRefName: $b1
      orderBy: {field: CREATED_AT, direction: DESC}
      first: $first
    ) {
      nodes {
        ...MergedPullRequestFields
      }
    }
    b2: pullRequests(
      states: [MERGED]
      headRefName: $b2
      orderBy: {field: CREATED_AT, direction: DESC}
      first: $first
    ) {
      nodes {
        ...MergedPullRequestFields
      }
    }
    b3: pullRequests(
      states: [MERGED]
      headRefName: $b3
      orderBy: {field: CREATED_AT, direction: DESC}
      first: $first
    ) {
      nodes {
        ...MergedPullRequestFields
      }
    }
    b4: pullRequests(
      states: [MERGED]
      headRefName: $b4
      orderBy: {field: CREATED_AT, direction: DESC}
      first: $first
    ) {
      nodes {
        ...MergedPullRequestFields
      }
    }
    b5: pullRequests(
      states: [MERGED]
      headRefName: $b5
      orderBy: {field: CREATED_AT, direction: DESC}
      first: $first
    ) {
      nodes {
        ...MergedPullRequestFields
      }
    }
    b6: pullRequests(
      states: [MERGED]
      headRefName: $b6
      orderBy: {field: CREATED_AT, direction: DESC}
      first: $first
    ) {
      nodes {
        ...MergedPullRequestFields
      }
    }
    b7: pullRequests(
      states: [MERGED]
      headRefName: $b7
      orderBy: {field: CREATED_AT, direction: DESC}
      first: $first
    ) {
      nodes {
        ...MergedPullRequestFields
      }
    }
    b8: pullRequests(
      states: [MERGED]
      headRefName: $b8
      orderBy: {field: CREATED_AT, direction: DESC}
      first: $first
    ) {
      nodes {
        ...MergedPullRequestFields
      }
    }
    b9: pullRequests(
      states: [MERGED]
      headRefName: $b9
      orderBy: {field: CREATED_AT, direction: DESC}
      first: $first
    ) {
      nodes {
        ...MergedPullRequestFields
      }
    }
  }
}
    fragment MergedPullRequestFields on PullRequest {
  number
  createdAt
  baseRefName
  baseRef {
    target {
      __typename
      oid
    }
    refUpdateRule {
      pattern
    }
  }
  headRefName
  headRefOid
  isCrossRepository
  commits(last: 20) {
    nodes {
      commit {
        oid
      }
    }
  }
  mergeCommit {
    oid
    parents(first: 2) {
      nodes {
        oid
      }
    }
  }
  stackEntry {
    position
    stack {
      number
    }
  }
}`) as unknown as TypedDocumentString<MergedPullRequestsQuery, MergedPullRequestsQueryVariables>;
export const MoveTermsDocument = new TypedDocumentString(`
    mutation MoveTerms($repositoryId: ID!, $before: GitObjectID!, $after: GitObjectID!) {
  updateRefs(
    input: {repositoryId: $repositoryId, refUpdates: [{name: "refs/lo/terms", beforeOid: $before, afterOid: $after, force: false}]}
  ) {
    clientMutationId
  }
}
    `) as unknown as TypedDocumentString<MoveTermsMutation, MoveTermsMutationVariables>;
export const PendingCommentsDocument = new TypedDocumentString(`
    query PendingComments($id: ID!, $first: Int!, $after: String) {
  rateLimit {
    cost
    limit
    remaining
    used
    resetAt
  }
  node(id: $id) {
    __typename
    ... on PullRequestReview {
      comments(first: $first, after: $after) {
        totalCount
        pageInfo {
          hasNextPage
          endCursor
        }
        nodes {
          id
        }
      }
    }
  }
}
    `) as unknown as TypedDocumentString<PendingCommentsQuery, PendingCommentsQueryVariables>;
export const PendingReviewDocument = new TypedDocumentString(`
    query PendingReview($owner: String!, $name: String!, $number: Int!, $login: String!) {
  rateLimit {
    cost
    limit
    remaining
    used
    resetAt
  }
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      reviews(states: [PENDING], author: $login, first: 1) {
        nodes {
          id
          commit {
            oid
          }
          comments {
            totalCount
          }
        }
      }
    }
  }
}
    `) as unknown as TypedDocumentString<PendingReviewQuery, PendingReviewQueryVariables>;
export const PullCommitsDocument = new TypedDocumentString(`
    query PullCommits($ids: [ID!]!) {
  rateLimit {
    cost
    limit
    remaining
    used
    resetAt
  }
  nodes(ids: $ids) {
    __typename
    ... on PullRequest {
      id
      number
      headRefOid
      oldest: commits(first: 100) {
        totalCount
        nodes {
          commit {
            id
            oid
          }
        }
      }
      latest: commits(last: 100) {
        nodes {
          commit {
            id
            oid
          }
        }
      }
    }
  }
}
    `) as unknown as TypedDocumentString<PullCommitsQuery, PullCommitsQueryVariables>;
export const PullRequestDocument = new TypedDocumentString(`
    query PullRequest($owner: String!, $name: String!, $number: Int!, $filesFirst: Int!, $filesAfter: String) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      id
      number
      title
      url
      state
      isDraft
      updatedAt
      author {
        __typename
        login
        avatarUrl
      }
      baseRefName
      baseRefOid
      headRefName
      headRefOid
      isCrossRepository
      headRepository {
        nameWithOwner
        isFork
      }
      files(first: $filesFirst, after: $filesAfter) {
        totalCount
        pageInfo {
          hasNextPage
          endCursor
        }
        nodes {
          path
          viewerViewedState
        }
      }
    }
  }
}
    `) as unknown as TypedDocumentString<PullRequestQuery, PullRequestQueryVariables>;
export const PullRequestCheckDocument = new TypedDocumentString(`
    query PullRequestCheck($owner: String!, $name: String!, $number: Int!) {
  rateLimit {
    cost
    limit
    remaining
    used
    resetAt
  }
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      updatedAt
      state
      isDraft
      baseRefName
      baseRefOid
      headRefOid
      reviewDecision
      mergeStateStatus
      statusCheckRollup {
        state
      }
      checkCounts: statusCheckRollup {
        contexts {
          checkRunCountsByState {
            state
            count
          }
          statusContextCountsByState {
            state
            count
          }
        }
      }
      mergeQueueEntry {
        state
        position
      }
      timelineItems {
        updatedAt
        totalCount
      }
      revisionEvents: timelineItems(
        itemTypes: [HEAD_REF_FORCE_PUSHED_EVENT, BASE_REF_FORCE_PUSHED_EVENT, BASE_REF_CHANGED_EVENT, AUTOMATIC_BASE_CHANGE_SUCCEEDED_EVENT]
      ) {
        filteredCount
      }
      commits {
        totalCount
      }
      reviews {
        totalCount
      }
      submittedReviews: reviews(
        states: [APPROVED, CHANGES_REQUESTED, COMMENTED, DISMISSED]
      ) {
        totalCount
      }
      reviewThreads(first: 100) {
        totalCount
        nodes {
          isResolved
          comments {
            totalCount
          }
        }
      }
      viewerPendingReview: reviews(states: [PENDING], first: 1) {
        nodes {
          viewerDidAuthor
          comments {
            totalCount
          }
        }
      }
      comments {
        totalCount
      }
      changedFiles
      lastEditedAt
      timelineEvents: timelineItems(
        itemTypes: [ISSUE_COMMENT, PULL_REQUEST_REVIEW, PULL_REQUEST_COMMIT, HEAD_REF_FORCE_PUSHED_EVENT, BASE_REF_FORCE_PUSHED_EVENT, LABELED_EVENT, UNLABELED_EVENT, ASSIGNED_EVENT, UNASSIGNED_EVENT, REVIEW_REQUESTED_EVENT, REVIEW_REQUEST_REMOVED_EVENT, CROSS_REFERENCED_EVENT, MERGED_EVENT, ADDED_TO_MERGE_QUEUE_EVENT, REMOVED_FROM_MERGE_QUEUE_EVENT, DEPLOYED_EVENT, DEPLOYMENT_ENVIRONMENT_CHANGED_EVENT, CONVERT_TO_DRAFT_EVENT, READY_FOR_REVIEW_EVENT, CLOSED_EVENT, REOPENED_EVENT, BASE_REF_CHANGED_EVENT, AUTOMATIC_BASE_CHANGE_SUCCEEDED_EVENT, AUTOMATIC_BASE_CHANGE_FAILED_EVENT, REVIEW_DISMISSED_EVENT, AUTO_MERGE_ENABLED_EVENT, AUTO_MERGE_DISABLED_EVENT, AUTO_REBASE_ENABLED_EVENT, AUTO_SQUASH_ENABLED_EVENT, ADDED_TO_STACK_EVENT, REMOVED_FROM_STACK_EVENT]
      ) {
        filteredCount
        updatedAt
      }
    }
  }
}
    `) as unknown as TypedDocumentString<PullRequestCheckQuery, PullRequestCheckQueryVariables>;
export const PullRequestRepositoriesDocument = new TypedDocumentString(`
    query PullRequestRepositories($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      isCrossRepository
      baseRepository {
        id
        nameWithOwner
      }
      headRepository {
        id
        nameWithOwner
      }
    }
  }
}
    `) as unknown as TypedDocumentString<PullRequestRepositoriesQuery, PullRequestRepositoriesQueryVariables>;
export const PullRequestRevisionsDocument = new TypedDocumentString(`
    query PullRequestRevisions($owner: String!, $name: String!, $number: Int!, $login: String!, $first: Int!, $timelineAfter: String, $reviewsAfter: String) {
  rateLimit {
    cost
    limit
    remaining
    used
    resetAt
  }
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      createdAt
      closed
      closedAt
      merged
      headRefName
      headRefOid
      baseRefName
      headRepository {
        name
        owner {
          __typename
          login
        }
      }
      mergeCommit {
        oid
        parents(first: 2) {
          nodes {
            oid
          }
        }
      }
      timelineItems(
        first: $first
        after: $timelineAfter
        itemTypes: [HEAD_REF_FORCE_PUSHED_EVENT, BASE_REF_FORCE_PUSHED_EVENT, BASE_REF_CHANGED_EVENT, AUTOMATIC_BASE_CHANGE_SUCCEEDED_EVENT]
      ) {
        filteredCount
        pageInfo {
          hasNextPage
          endCursor
        }
        nodes {
          __typename
          ... on HeadRefForcePushedEvent {
            createdAt
            beforeCommit {
              oid
            }
            afterCommit {
              oid
            }
          }
          ... on BaseRefForcePushedEvent {
            createdAt
            beforeCommit {
              oid
            }
            afterCommit {
              oid
            }
          }
          ... on BaseRefChangedEvent {
            createdAt
            previousRefName
            currentRefName
          }
          ... on AutomaticBaseChangeSucceededEvent {
            createdAt
            oldBase
            newBase
          }
        }
      }
      reviews(
        first: $first
        after: $reviewsAfter
        states: [APPROVED, CHANGES_REQUESTED, COMMENTED, DISMISSED]
      ) {
        totalCount
        pageInfo {
          hasNextPage
          endCursor
        }
        nodes {
          submittedAt
          commit {
            oid
          }
          author {
            __typename
            login
          }
        }
      }
      viewerLastReview: reviews(
        last: 1
        author: $login
        states: [APPROVED, CHANGES_REQUESTED, COMMENTED, DISMISSED]
      ) {
        nodes {
          submittedAt
          commit {
            oid
          }
        }
      }
      commits(last: 100) {
        nodes {
          commit {
            oid
            checkSuites(first: 10) {
              nodes {
                createdAt
                branch {
                  name
                }
                push {
                  previousSha
                  nextSha
                }
              }
            }
          }
        }
      }
    }
  }
}
    `) as unknown as TypedDocumentString<PullRequestRevisionsQuery, PullRequestRevisionsQueryVariables>;
export const PullRequestSidebarDocument = new TypedDocumentString(`
    query PullRequestSidebar($owner: String!, $name: String!, $number: Int!) {
  rateLimit {
    cost
    limit
    remaining
    used
    resetAt
  }
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      isDraft
      labels(first: 100) {
        nodes {
          name
          color
        }
      }
      reviewRequests(first: 100) {
        nodes {
          requestedReviewer {
            __typename
            ... on User {
              login
            }
            ... on Bot {
              login
            }
            ... on Mannequin {
              login
            }
            ... on Team {
              combinedSlug
            }
            ... on EnterpriseTeam {
              slug
            }
          }
        }
      }
      latestReviews(first: 100) {
        nodes {
          author {
            __typename
            login
          }
          state
        }
      }
      assignees(first: 100) {
        nodes {
          __typename
          login
        }
      }
    }
  }
}
    `) as unknown as TypedDocumentString<PullRequestSidebarQuery, PullRequestSidebarQueryVariables>;
export const PullRequestStatesDocument = new TypedDocumentString(`
    query PullRequestStates($ids: [ID!]!) {
  rateLimit {
    cost
    limit
    remaining
    used
    resetAt
  }
  nodes(ids: $ids) {
    __typename
    ... on PullRequest {
      id
      title
      state
      isDraft
    }
  }
}
    `) as unknown as TypedDocumentString<PullRequestStatesQuery, PullRequestStatesQueryVariables>;
export const QueueAroundDocument = new TypedDocumentString(`
    query QueueAround($owner: String!, $name: String!, $branch: String!) {
  rateLimit {
    cost
    limit
    remaining
    used
    resetAt
  }
  repository(owner: $owner, name: $name) {
    defaultBranchRef {
      name
    }
    pullRequests(
      states: OPEN
      first: 100
      orderBy: {field: CREATED_AT, direction: DESC}
    ) {
      nodes {
        baseRefName
      }
    }
    mergeQueue(branch: $branch) {
      entries(first: 100) {
        nodes {
          pullRequest {
            number
            stackEntry {
              stack {
                entries(first: 50) {
                  nodes {
                    pullRequest {
                      number
                      state
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  }
}
    `) as unknown as TypedDocumentString<QueueAroundQuery, QueueAroundQueryVariables>;
export const QueueRemovalDocument = new TypedDocumentString(`
    query QueueRemoval($owner: String!, $name: String!, $number: Int!) {
  rateLimit {
    cost
    limit
    remaining
    used
    resetAt
  }
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      number
      title
      url
      state
      isInMergeQueue
      timelineItems(last: 1, itemTypes: [REMOVED_FROM_MERGE_QUEUE_EVENT]) {
        nodes {
          __typename
          ... on RemovedFromMergeQueueEvent {
            createdAt
            reason
            actor {
              __typename
              login
            }
            beforeCommit {
              oid
              statusCheckRollup {
                contexts(first: 50) {
                  nodes {
                    ...QueueCheck
                  }
                }
              }
            }
          }
        }
      }
    }
  }
}
    fragment QueueCheck on StatusCheckRollupContext {
  __typename
  ... on CheckRun {
    name
    status
    conclusion
    detailsUrl
    url
  }
  ... on StatusContext {
    context
    state
    targetUrl
  }
}`) as unknown as TypedDocumentString<QueueRemovalQuery, QueueRemovalQueryVariables>;
export const QueueViewDocument = new TypedDocumentString(`
    query QueueView($owner: String!, $name: String!, $branch: String!) {
  rateLimit {
    cost
    limit
    remaining
    used
    resetAt
  }
  repository(owner: $owner, name: $name) {
    viewerPermission
    mergeQueue(branch: $branch) {
      url
      nextEntryEstimatedTimeToMerge
      configuration {
        mergeMethod
        mergingStrategy
        maximumEntriesToBuild
      }
      entries(first: 100) {
        totalCount
        nodes {
          id
          position
          state
          enqueuedAt
          estimatedTimeToMerge
          jump
          solo
          enqueuer {
            __typename
            login
          }
          baseCommit {
            oid
          }
          headCommit {
            oid
            statusCheckRollup {
              contexts(first: 50) {
                nodes {
                  ...QueueCheck
                }
              }
            }
          }
          pullRequest {
            id
            number
            title
            url
            headRefOid
            viewerDidAuthor
            author {
              __typename
              login
            }
          }
        }
      }
    }
  }
}
    fragment QueueCheck on StatusCheckRollupContext {
  __typename
  ... on CheckRun {
    name
    status
    conclusion
    detailsUrl
    url
  }
  ... on StatusContext {
    context
    state
    targetUrl
  }
}`) as unknown as TypedDocumentString<QueueViewQuery, QueueViewQueryVariables>;
export const QueueWaitingDocument = new TypedDocumentString(`
    query QueueWaiting($owner: String!, $name: String!, $branch: String!) {
  rateLimit {
    cost
    limit
    remaining
    used
    resetAt
  }
  repository(owner: $owner, name: $name) {
    pullRequests(
      baseRefName: $branch
      states: [OPEN]
      orderBy: {field: UPDATED_AT, direction: DESC}
      first: 100
    ) {
      totalCount
      nodes {
        id
        number
        title
        url
        headRefOid
        isInMergeQueue
        viewerDidAuthor
        author {
          __typename
          login
        }
        reviewDecision
        statusCheckRollup {
          state
        }
        autoMergeRequest {
          enabledAt
          mergeMethod
          enabledBy {
            __typename
            login
          }
        }
      }
    }
  }
}
    `) as unknown as TypedDocumentString<QueueWaitingQuery, QueueWaitingQueryVariables>;
export const RenderedBodiesDocument = new TypedDocumentString(`
    query RenderedBodies($owner: String!, $name: String!, $number: Int!, $description: Boolean!, $ids: [ID!]!) {
  rateLimit {
    cost
    limit
    remaining
    used
    resetAt
  }
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) @include(if: $description) {
      bodyHTML
    }
  }
  nodes(ids: $ids) {
    __typename
    ... on IssueComment {
      id
      bodyHTML
    }
    ... on PullRequestReview {
      id
      bodyHTML
    }
    ... on PullRequestReviewComment {
      id
      bodyHTML
    }
  }
}
    `) as unknown as TypedDocumentString<RenderedBodiesQuery, RenderedBodiesQueryVariables>;
export const ResolveReviewThreadDocument = new TypedDocumentString(`
    mutation ResolveReviewThread($threadId: ID!) {
  resolveReviewThread(input: {threadId: $threadId}) {
    thread {
      id
      isResolved
    }
    now: thread {
      ...ThreadFields
    }
  }
}
    fragment ThreadFields on PullRequestReviewThread {
  id
  path
  subjectType
  diffSide
  startDiffSide
  line
  startLine
  originalLine
  originalStartLine
  isOutdated
  isResolved
  viewerCanReply
  viewerCanResolve
  viewerCanUnresolve
}`) as unknown as TypedDocumentString<ResolveReviewThreadMutation, ResolveReviewThreadMutationVariables>;
export const ReviewCommentDocument = new TypedDocumentString(`
    query ReviewComment($comment: ID!, $thread: ID!) {
  rateLimit {
    cost
    limit
    remaining
    used
    resetAt
  }
  comment: node(id: $comment) {
    __typename
    ... on PullRequestReviewComment {
      id
      author {
        __typename
        login
      }
      body
      state
      lastEditedAt
      editor {
        __typename
        login
      }
      viewerDidAuthor
      viewerCanUpdate
      viewerCanDelete
      viewerCannotUpdateReasons
      pullRequestReview {
        state
        comments {
          totalCount
        }
      }
    }
  }
  thread: node(id: $thread) {
    __typename
    ... on PullRequestReviewThread {
      isResolved
      comments {
        totalCount
      }
    }
  }
}
    `) as unknown as TypedDocumentString<ReviewCommentQuery, ReviewCommentQueryVariables>;
export const ReviewStateDocument = new TypedDocumentString(`
    query ReviewState($id: ID!) {
  node(id: $id) {
    __typename
    ... on PullRequestReview {
      state
    }
  }
}
    `) as unknown as TypedDocumentString<ReviewStateQuery, ReviewStateQueryVariables>;
export const ReviewThreadCommentsDocument = new TypedDocumentString(`
    query ReviewThreadComments($id: ID!, $first: Int!, $after: String) {
  rateLimit {
    cost
    limit
    remaining
    used
    resetAt
  }
  node(id: $id) {
    __typename
    ... on PullRequestReviewThread {
      comments(first: $first, after: $after) {
        totalCount
        pageInfo {
          hasNextPage
          endCursor
        }
        nodes {
          ...ReviewComment
        }
      }
    }
  }
}
    fragment ReviewComment on PullRequestReviewComment {
  id
  author {
    __typename
    login
  }
  body
  state
  createdAt
  url
  isMinimized
  minimizedReason
  viewerCanUpdate
  viewerCanDelete
  commit {
    oid
  }
  originalCommit {
    oid
  }
  pullRequestReview {
    id
  }
}`) as unknown as TypedDocumentString<ReviewThreadCommentsQuery, ReviewThreadCommentsQueryVariables>;
export const ReviewThreadCursorsDocument = new TypedDocumentString(`
    query ReviewThreadCursors($owner: String!, $name: String!, $number: Int!, $after: String) {
  rateLimit {
    cost
    limit
    remaining
    used
    resetAt
  }
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      reviewThreads(first: 100, after: $after) {
        totalCount
        pageInfo {
          hasNextPage
          endCursor
        }
        edges {
          cursor
        }
      }
    }
  }
}
    `) as unknown as TypedDocumentString<ReviewThreadCursorsQuery, ReviewThreadCursorsQueryVariables>;
export const ReviewThreadsDocument = new TypedDocumentString(`
    query ReviewThreads($owner: String!, $name: String!, $number: Int!, $first: Int!, $after: String) {
  rateLimit {
    cost
    limit
    remaining
    used
    resetAt
  }
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      reviewThreads(first: $first, after: $after) {
        totalCount
        pageInfo {
          hasNextPage
          endCursor
        }
        nodes {
          id
          path
          subjectType
          diffSide
          startDiffSide
          line
          startLine
          originalLine
          originalStartLine
          isOutdated
          isResolved
          viewerCanReply
          viewerCanResolve
          viewerCanUnresolve
          comments(first: $first) {
            totalCount
            pageInfo {
              hasNextPage
              endCursor
            }
            nodes {
              ...ReviewComment
            }
          }
        }
      }
    }
  }
}
    fragment ReviewComment on PullRequestReviewComment {
  id
  author {
    __typename
    login
  }
  body
  state
  createdAt
  url
  isMinimized
  minimizedReason
  viewerCanUpdate
  viewerCanDelete
  commit {
    oid
  }
  originalCommit {
    oid
  }
  pullRequestReview {
    id
  }
}`) as unknown as TypedDocumentString<ReviewThreadsQuery, ReviewThreadsQueryVariables>;
export const SearchPullRequestsDocument = new TypedDocumentString(`
    query SearchPullRequests($query: String!, $first: Int!) {
  rateLimit {
    cost
    limit
    remaining
    used
    resetAt
  }
  search(query: $query, type: ISSUE_ADVANCED, first: $first) {
    nodes {
      __typename
      ... on PullRequest {
        number
        title
        state
        isDraft
        author {
          __typename
          login
        }
        repository {
          nameWithOwner
        }
      }
    }
  }
}
    `) as unknown as TypedDocumentString<SearchPullRequestsQuery, SearchPullRequestsQueryVariables>;
export const StackLayersDocument = new TypedDocumentString(`
    query StackLayers($ids: [ID!]!) {
  rateLimit {
    cost
    limit
    remaining
    used
    resetAt
  }
  nodes(ids: $ids) {
    __typename
    ... on PullRequest {
      id
      number
      state
      headRefOid
      reviewDecision
      statusCheckRollup {
        state
      }
      isInMergeQueue
      mergeQueueEntry {
        position
        state
      }
      files(first: 100) {
        totalCount
        nodes {
          viewerViewedState
        }
      }
      reviewThreads(first: 100) {
        totalCount
        nodes {
          isResolved
        }
      }
      movedFrom: timelineItems(
        itemTypes: [AUTOMATIC_BASE_CHANGE_SUCCEEDED_EVENT, BASE_REF_CHANGED_EVENT]
        last: 1
      ) {
        nodes {
          __typename
          ... on AutomaticBaseChangeSucceededEvent {
            oldBase
          }
          ... on BaseRefChangedEvent {
            previousRefName
          }
        }
      }
    }
  }
}
    `) as unknown as TypedDocumentString<StackLayersQuery, StackLayersQueryVariables>;
export const StackNeighboursDocument = new TypedDocumentString(`
    query StackNeighbours($owner: String!, $name: String!, $ids: [ID!]!, $first: Int!, $base0: String, $head0: String, $after0: String, $ask0: Boolean!, $base1: String, $head1: String, $after1: String, $ask1: Boolean!, $base2: String, $head2: String, $after2: String, $ask2: Boolean!, $base3: String, $head3: String, $after3: String, $ask3: Boolean!, $base4: String, $head4: String, $after4: String, $ask4: Boolean!, $base5: String, $head5: String, $after5: String, $ask5: Boolean!, $base6: String, $head6: String, $after6: String, $ask6: Boolean!, $base7: String, $head7: String, $after7: String, $ask7: Boolean!, $base8: String, $head8: String, $after8: String, $ask8: Boolean!, $base9: String, $head9: String, $after9: String, $ask9: Boolean!) {
  rateLimit {
    cost
    limit
    remaining
    used
    resetAt
  }
  repository(owner: $owner, name: $name) {
    id
    defaultBranchRef {
      name
    }
    branch0: pullRequests(
      states: [OPEN]
      baseRefName: $base0
      headRefName: $head0
      orderBy: {field: CREATED_AT, direction: DESC}
      first: $first
      after: $after0
    ) @include(if: $ask0) {
      ...OpenPullRequestPage
    }
    branch1: pullRequests(
      states: [OPEN]
      baseRefName: $base1
      headRefName: $head1
      orderBy: {field: CREATED_AT, direction: DESC}
      first: $first
      after: $after1
    ) @include(if: $ask1) {
      ...OpenPullRequestPage
    }
    branch2: pullRequests(
      states: [OPEN]
      baseRefName: $base2
      headRefName: $head2
      orderBy: {field: CREATED_AT, direction: DESC}
      first: $first
      after: $after2
    ) @include(if: $ask2) {
      ...OpenPullRequestPage
    }
    branch3: pullRequests(
      states: [OPEN]
      baseRefName: $base3
      headRefName: $head3
      orderBy: {field: CREATED_AT, direction: DESC}
      first: $first
      after: $after3
    ) @include(if: $ask3) {
      ...OpenPullRequestPage
    }
    branch4: pullRequests(
      states: [OPEN]
      baseRefName: $base4
      headRefName: $head4
      orderBy: {field: CREATED_AT, direction: DESC}
      first: $first
      after: $after4
    ) @include(if: $ask4) {
      ...OpenPullRequestPage
    }
    branch5: pullRequests(
      states: [OPEN]
      baseRefName: $base5
      headRefName: $head5
      orderBy: {field: CREATED_AT, direction: DESC}
      first: $first
      after: $after5
    ) @include(if: $ask5) {
      ...OpenPullRequestPage
    }
    branch6: pullRequests(
      states: [OPEN]
      baseRefName: $base6
      headRefName: $head6
      orderBy: {field: CREATED_AT, direction: DESC}
      first: $first
      after: $after6
    ) @include(if: $ask6) {
      ...OpenPullRequestPage
    }
    branch7: pullRequests(
      states: [OPEN]
      baseRefName: $base7
      headRefName: $head7
      orderBy: {field: CREATED_AT, direction: DESC}
      first: $first
      after: $after7
    ) @include(if: $ask7) {
      ...OpenPullRequestPage
    }
    branch8: pullRequests(
      states: [OPEN]
      baseRefName: $base8
      headRefName: $head8
      orderBy: {field: CREATED_AT, direction: DESC}
      first: $first
      after: $after8
    ) @include(if: $ask8) {
      ...OpenPullRequestPage
    }
    branch9: pullRequests(
      states: [OPEN]
      baseRefName: $base9
      headRefName: $head9
      orderBy: {field: CREATED_AT, direction: DESC}
      first: $first
      after: $after9
    ) @include(if: $ask9) {
      ...OpenPullRequestPage
    }
  }
  nodes(ids: $ids) {
    __typename
    ... on PullRequest {
      ...OpenPullRequestFields
      state
      mergeCommit {
        ...MergeCommitFields
      }
      inStack: stackEntry {
        stack {
          entries(first: 50) {
            nodes {
              pullRequest {
                id
                number
                state
              }
            }
          }
        }
      }
    }
  }
}
    fragment OpenPullRequestPage on PullRequestConnection {
  pageInfo {
    hasNextPage
    endCursor
  }
  nodes {
    ...OpenPullRequestFields
  }
}
fragment OpenPullRequestFields on PullRequest {
  id
  number
  title
  isDraft
  createdAt
  author {
    __typename
    login
  }
  baseRefName
  baseRef {
    target {
      __typename
      oid
    }
    refUpdateRule {
      pattern
    }
  }
  headRefName
  headRefOid
  headRef {
    refUpdateRule {
      pattern
    }
  }
  isCrossRepository
  commits(last: 20) {
    totalCount
    nodes {
      commit {
        id
        oid
      }
    }
  }
  stackEntry {
    position
    stack {
      number
      size
      baseRefName
    }
  }
}
fragment MergeCommitFields on Commit {
  oid
  parents(first: 2) {
    nodes {
      oid
    }
  }
}`) as unknown as TypedDocumentString<StackNeighboursQuery, StackNeighboursQueryVariables>;
export const StackRecordDocument = new TypedDocumentString(`
    query StackRecord($owner: String!, $name: String!, $number: Int!, $after: String) {
  rateLimit {
    cost
    limit
    remaining
    used
    resetAt
  }
  repository(owner: $owner, name: $name) {
    nameWithOwner
    defaultBranchRef {
      name
    }
    pullRequest(number: $number) {
      ...RecordedPullRequest
      ...RecordedParents
      broughtBy: commits(last: 20) {
        nodes {
          commit {
            associatedPullRequests(first: 3) {
              nodes {
                id
              }
            }
          }
        }
      }
      stackEntry {
        stack {
          baseRefName
          entries(first: 25, after: $after) {
            pageInfo {
              hasNextPage
              endCursor
            }
            nodes {
              position
              pullRequest {
                ...RecordedPullRequest
                ...RecordedParents
              }
            }
          }
        }
      }
    }
  }
}
    fragment RecordedPullRequest on PullRequest {
  id
  number
  state
  isDraft
  title
  author {
    __typename
    login
  }
  createdAt
  mergedAt
  closedAt
  baseRefName
  baseRefOid
  baseRef {
    refUpdateRule {
      pattern
    }
  }
  headRefName
  headRefOid
  isCrossRepository
  mergeCommit {
    oid
    parents(first: 2) {
      nodes {
        oid
      }
    }
  }
  commits(last: 20) {
    nodes {
      commit {
        oid
      }
    }
  }
  moves: timelineItems(
    itemTypes: [AUTOMATIC_BASE_CHANGE_SUCCEEDED_EVENT, BASE_REF_CHANGED_EVENT, HEAD_REF_DELETED_EVENT]
    last: 20
  ) {
    nodes {
      __typename
      ... on AutomaticBaseChangeSucceededEvent {
        createdAt
        oldBase
        newBase
      }
      ... on BaseRefChangedEvent {
        createdAt
        previousRefName
        currentRefName
      }
      ... on HeadRefDeletedEvent {
        createdAt
      }
    }
  }
  stackEntry {
    position
    stack {
      number
    }
  }
}
fragment RecordedParents on PullRequest {
  commits(last: 20) {
    nodes {
      commit {
        oid
        parents(first: 2) {
          nodes {
            oid
          }
        }
      }
    }
  }
}`) as unknown as TypedDocumentString<StackRecordQuery, StackRecordQueryVariables>;
export const StackRecordAboveDocument = new TypedDocumentString(`
    query StackRecordAbove($owner: String!, $name: String!, $branch: String!, $onBranch: Boolean!, $search: String!, $searched: Boolean!, $first: Int!, $after: String) {
  rateLimit {
    cost
    limit
    remaining
    used
    resetAt
  }
  repository(owner: $owner, name: $name) {
    nameWithOwner
    pullRequests(
      baseRefName: $branch
      orderBy: {field: CREATED_AT, direction: DESC}
      first: 30
    ) @include(if: $onBranch) {
      totalCount
      nodes {
        ...RecordedPullRequest
      }
    }
  }
  search(query: $search, type: ISSUE, first: $first, after: $after) @include(if: $searched) {
    pageInfo {
      hasNextPage
      endCursor
    }
    nodes {
      __typename
      ...RecordedPullRequest
    }
  }
}
    fragment RecordedPullRequest on PullRequest {
  id
  number
  state
  isDraft
  title
  author {
    __typename
    login
  }
  createdAt
  mergedAt
  closedAt
  baseRefName
  baseRefOid
  baseRef {
    refUpdateRule {
      pattern
    }
  }
  headRefName
  headRefOid
  isCrossRepository
  mergeCommit {
    oid
    parents(first: 2) {
      nodes {
        oid
      }
    }
  }
  commits(last: 20) {
    nodes {
      commit {
        oid
      }
    }
  }
  moves: timelineItems(
    itemTypes: [AUTOMATIC_BASE_CHANGE_SUCCEEDED_EVENT, BASE_REF_CHANGED_EVENT, HEAD_REF_DELETED_EVENT]
    last: 20
  ) {
    nodes {
      __typename
      ... on AutomaticBaseChangeSucceededEvent {
        createdAt
        oldBase
        newBase
      }
      ... on BaseRefChangedEvent {
        createdAt
        previousRefName
        currentRefName
      }
      ... on HeadRefDeletedEvent {
        createdAt
      }
    }
  }
  stackEntry {
    position
    stack {
      number
    }
  }
}`) as unknown as TypedDocumentString<StackRecordAboveQuery, StackRecordAboveQueryVariables>;
export const StackRecordBelowDocument = new TypedDocumentString(`
    query StackRecordBelow($owner: String!, $name: String!, $b0: String!, $b1: String!, $b2: String!, $b3: String!, $b4: String!, $ids: [ID!]!) {
  rateLimit {
    cost
    limit
    remaining
    used
    resetAt
  }
  repository(owner: $owner, name: $name) {
    nameWithOwner
    b0: pullRequests(
      headRefName: $b0
      orderBy: {field: CREATED_AT, direction: DESC}
      first: 5
    ) {
      totalCount
      nodes {
        ...RecordedPullRequest
      }
    }
    b1: pullRequests(
      headRefName: $b1
      orderBy: {field: CREATED_AT, direction: DESC}
      first: 5
    ) {
      totalCount
      nodes {
        ...RecordedPullRequest
      }
    }
    b2: pullRequests(
      headRefName: $b2
      orderBy: {field: CREATED_AT, direction: DESC}
      first: 5
    ) {
      totalCount
      nodes {
        ...RecordedPullRequest
      }
    }
    b3: pullRequests(
      headRefName: $b3
      orderBy: {field: CREATED_AT, direction: DESC}
      first: 5
    ) {
      totalCount
      nodes {
        ...RecordedPullRequest
      }
    }
    b4: pullRequests(
      headRefName: $b4
      orderBy: {field: CREATED_AT, direction: DESC}
      first: 5
    ) {
      totalCount
      nodes {
        ...RecordedPullRequest
      }
    }
  }
  nodes(ids: $ids) {
    __typename
    ... on PullRequest {
      repository {
        nameWithOwner
      }
    }
    ...RecordedPullRequest
    ...RecordedParents
  }
}
    fragment RecordedPullRequest on PullRequest {
  id
  number
  state
  isDraft
  title
  author {
    __typename
    login
  }
  createdAt
  mergedAt
  closedAt
  baseRefName
  baseRefOid
  baseRef {
    refUpdateRule {
      pattern
    }
  }
  headRefName
  headRefOid
  isCrossRepository
  mergeCommit {
    oid
    parents(first: 2) {
      nodes {
        oid
      }
    }
  }
  commits(last: 20) {
    nodes {
      commit {
        oid
      }
    }
  }
  moves: timelineItems(
    itemTypes: [AUTOMATIC_BASE_CHANGE_SUCCEEDED_EVENT, BASE_REF_CHANGED_EVENT, HEAD_REF_DELETED_EVENT]
    last: 20
  ) {
    nodes {
      __typename
      ... on AutomaticBaseChangeSucceededEvent {
        createdAt
        oldBase
        newBase
      }
      ... on BaseRefChangedEvent {
        createdAt
        previousRefName
        currentRefName
      }
      ... on HeadRefDeletedEvent {
        createdAt
      }
    }
  }
  stackEntry {
    position
    stack {
      number
    }
  }
}
fragment RecordedParents on PullRequest {
  commits(last: 20) {
    nodes {
      commit {
        oid
        parents(first: 2) {
          nodes {
            oid
          }
        }
      }
    }
  }
}`) as unknown as TypedDocumentString<StackRecordBelowQuery, StackRecordBelowQueryVariables>;
export const SubmitPullRequestReviewDocument = new TypedDocumentString(`
    mutation SubmitPullRequestReview($pullRequestReviewId: ID!, $event: PullRequestReviewEvent!, $body: String) {
  submitPullRequestReview(
    input: {pullRequestReviewId: $pullRequestReviewId, event: $event, body: $body}
  ) {
    pullRequestReview {
      id
      state
    }
    now: pullRequestReview {
      ...ReviewItem
      ...ReviewReplies
    }
  }
}
    fragment ReviewItem on PullRequestReview {
  id
  author {
    __typename
    login
  }
  body
  state
  createdAt
  submittedAt
  lastEditedAt
  url
  isMinimized
  commit {
    oid
  }
  comments {
    totalCount
  }
}
fragment ReviewReplies on PullRequestReview {
  replies: comments(first: 100) {
    nodes {
      replyTo {
        id
      }
    }
  }
}`) as unknown as TypedDocumentString<SubmitPullRequestReviewMutation, SubmitPullRequestReviewMutationVariables>;
export const TermsAccessDocument = new TypedDocumentString(`
    query TermsAccess($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) {
    id
    viewerPermission
  }
}
    `) as unknown as TypedDocumentString<TermsAccessQuery, TermsAccessQueryVariables>;
export const TermsPullDocument = new TypedDocumentString(`
    query TermsPull($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      state
    }
  }
}
    `) as unknown as TypedDocumentString<TermsPullQuery, TermsPullQueryVariables>;
export const TimelineDocument = new TypedDocumentString(`
    query Timeline($owner: String!, $name: String!, $number: Int!, $last: Int!, $before: String) {
  rateLimit {
    cost
    limit
    remaining
    used
    resetAt
  }
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      author {
        __typename
        login
      }
      body
      createdAt
      lastEditedAt
      timelineEvents: timelineItems(
        itemTypes: [ISSUE_COMMENT, PULL_REQUEST_REVIEW, PULL_REQUEST_COMMIT, HEAD_REF_FORCE_PUSHED_EVENT, BASE_REF_FORCE_PUSHED_EVENT, LABELED_EVENT, UNLABELED_EVENT, ASSIGNED_EVENT, UNASSIGNED_EVENT, REVIEW_REQUESTED_EVENT, REVIEW_REQUEST_REMOVED_EVENT, CROSS_REFERENCED_EVENT, MERGED_EVENT, ADDED_TO_MERGE_QUEUE_EVENT, REMOVED_FROM_MERGE_QUEUE_EVENT, DEPLOYED_EVENT, DEPLOYMENT_ENVIRONMENT_CHANGED_EVENT, CONVERT_TO_DRAFT_EVENT, READY_FOR_REVIEW_EVENT, CLOSED_EVENT, REOPENED_EVENT, BASE_REF_CHANGED_EVENT, AUTOMATIC_BASE_CHANGE_SUCCEEDED_EVENT, AUTOMATIC_BASE_CHANGE_FAILED_EVENT, REVIEW_DISMISSED_EVENT, AUTO_MERGE_ENABLED_EVENT, AUTO_MERGE_DISABLED_EVENT, AUTO_REBASE_ENABLED_EVENT, AUTO_SQUASH_ENABLED_EVENT, ADDED_TO_STACK_EVENT, REMOVED_FROM_STACK_EVENT]
      ) {
        updatedAt
      }
      timelineItems(last: $last, before: $before) {
        filteredCount
        pageInfo {
          hasPreviousPage
          startCursor
        }
        edges {
          cursor
          node {
            __typename
            ... on IssueComment {
              id
              author {
                __typename
                login
              }
              body
              createdAt
              lastEditedAt
              url
              isMinimized
              minimizedReason
              viewerCanUpdate
              viewerCanDelete
            }
            ... on PullRequestReview {
              id
              author {
                __typename
                login
              }
              body
              state
              createdAt
              submittedAt
              lastEditedAt
              url
              isMinimized
              commit {
                oid
              }
              comments {
                totalCount
              }
            }
            ... on PullRequestCommit {
              gitCommit: commit {
                oid
                messageHeadline
                committedDate
                author {
                  name
                  user {
                    login
                  }
                }
                statusCheckRollup {
                  state
                }
              }
            }
            ... on HeadRefForcePushedEvent {
              actor {
                __typename
                login
              }
              createdAt
              beforeCommit {
                oid
              }
              afterCommit {
                oid
              }
            }
            ... on BaseRefForcePushedEvent {
              actor {
                __typename
                login
              }
              createdAt
              beforeCommit {
                oid
              }
              afterCommit {
                oid
              }
            }
            ... on LabeledEvent {
              actor {
                __typename
                login
              }
              createdAt
              label {
                name
                color
              }
            }
            ... on UnlabeledEvent {
              actor {
                __typename
                login
              }
              createdAt
              label {
                name
                color
              }
            }
            ... on AssignedEvent {
              actor {
                __typename
                login
              }
              createdAt
              assignee {
                __typename
                ... on User {
                  login
                }
                ... on Bot {
                  login
                }
                ... on Mannequin {
                  login
                }
                ... on Organization {
                  login
                }
              }
            }
            ... on UnassignedEvent {
              actor {
                __typename
                login
              }
              createdAt
              assignee {
                __typename
                ... on User {
                  login
                }
                ... on Bot {
                  login
                }
                ... on Mannequin {
                  login
                }
                ... on Organization {
                  login
                }
              }
            }
            ... on ReviewRequestedEvent {
              actor {
                __typename
                login
              }
              createdAt
              requestedReviewer {
                __typename
                ... on User {
                  login
                }
                ... on Bot {
                  login
                }
                ... on Mannequin {
                  login
                }
                ... on Team {
                  combinedSlug
                }
                ... on EnterpriseTeam {
                  slug
                }
              }
            }
            ... on ReviewRequestRemovedEvent {
              actor {
                __typename
                login
              }
              createdAt
              requestedReviewer {
                __typename
                ... on User {
                  login
                }
                ... on Bot {
                  login
                }
                ... on Mannequin {
                  login
                }
                ... on Team {
                  combinedSlug
                }
                ... on EnterpriseTeam {
                  slug
                }
              }
            }
            ... on CrossReferencedEvent {
              actor {
                __typename
                login
              }
              createdAt
              willCloseTarget
              source {
                __typename
                ... on Issue {
                  number
                  title
                  url
                  repository {
                    nameWithOwner
                  }
                }
                ... on PullRequest {
                  number
                  title
                  url
                  repository {
                    nameWithOwner
                  }
                }
              }
            }
            ... on MergedEvent {
              actor {
                __typename
                login
              }
              createdAt
              commit {
                oid
              }
              mergeRefName
            }
            ... on AddedToMergeQueueEvent {
              actor {
                __typename
                login
              }
              createdAt
            }
            ... on RemovedFromMergeQueueEvent {
              actor {
                __typename
                login
              }
              createdAt
              reason
            }
            ... on DeployedEvent {
              actor {
                __typename
                login
              }
              createdAt
              deployment {
                environment
                latestStatus {
                  state
                }
              }
            }
            ... on DeploymentEnvironmentChangedEvent {
              actor {
                __typename
                login
              }
              createdAt
              deploymentStatus {
                state
                deployment {
                  environment
                }
              }
            }
            ... on ConvertToDraftEvent {
              actor {
                __typename
                login
              }
              createdAt
            }
            ... on ReadyForReviewEvent {
              actor {
                __typename
                login
              }
              createdAt
            }
            ... on ClosedEvent {
              actor {
                __typename
                login
              }
              createdAt
            }
            ... on ReopenedEvent {
              actor {
                __typename
                login
              }
              createdAt
            }
            ... on BaseRefChangedEvent {
              actor {
                __typename
                login
              }
              createdAt
              previousRefName
              currentRefName
            }
            ... on AutomaticBaseChangeSucceededEvent {
              actor {
                __typename
                login
              }
              createdAt
              oldBase
              newBase
            }
            ... on AutomaticBaseChangeFailedEvent {
              actor {
                __typename
                login
              }
              createdAt
              oldBase
              newBase
            }
            ... on ReviewDismissedEvent {
              actor {
                __typename
                login
              }
              createdAt
              dismissalMessage
              previousReviewState
              review {
                id
                author {
                  __typename
                  login
                }
              }
            }
            ... on AutoMergeEnabledEvent {
              actor {
                __typename
                login
              }
              createdAt
            }
            ... on AutoMergeDisabledEvent {
              actor {
                __typename
                login
              }
              createdAt
              reason
            }
            ... on AutoRebaseEnabledEvent {
              actor {
                __typename
                login
              }
              createdAt
            }
            ... on AutoSquashEnabledEvent {
              actor {
                __typename
                login
              }
              createdAt
            }
            ... on AddedToStackEvent {
              actor {
                __typename
                login
              }
              createdAt
              stackNumber
            }
            ... on RemovedFromStackEvent {
              actor {
                __typename
                login
              }
              createdAt
              stackNumber
            }
          }
        }
      }
    }
  }
}
    `) as unknown as TypedDocumentString<TimelineQuery, TimelineQueryVariables>;
export const TrunkRulesDocument = new TypedDocumentString(`
    query TrunkRules($owner: String!, $name: String!) {
  rateLimit {
    cost
    limit
    remaining
    used
    resetAt
  }
  repository(owner: $owner, name: $name) {
    rulesets(first: 100, targets: [BRANCH]) {
      nodes {
        enforcement
        conditions {
          refName {
            include
            exclude
          }
        }
        rules(first: 50) {
          nodes {
            type
          }
        }
      }
    }
  }
}
    `) as unknown as TypedDocumentString<TrunkRulesQuery, TrunkRulesQueryVariables>;
export const UnmarkFileAsViewedDocument = new TypedDocumentString(`
    mutation UnmarkFileAsViewed($pullRequestId: ID!, $path: String!) {
  unmarkFileAsViewed(input: {pullRequestId: $pullRequestId, path: $path}) {
    pullRequest {
      id
    }
  }
}
    `) as unknown as TypedDocumentString<UnmarkFileAsViewedMutation, UnmarkFileAsViewedMutationVariables>;
export const UnresolveReviewThreadDocument = new TypedDocumentString(`
    mutation UnresolveReviewThread($threadId: ID!) {
  unresolveReviewThread(input: {threadId: $threadId}) {
    thread {
      id
      isResolved
    }
    now: thread {
      ...ThreadFields
    }
  }
}
    fragment ThreadFields on PullRequestReviewThread {
  id
  path
  subjectType
  diffSide
  startDiffSide
  line
  startLine
  originalLine
  originalStartLine
  isOutdated
  isResolved
  viewerCanReply
  viewerCanResolve
  viewerCanUnresolve
}`) as unknown as TypedDocumentString<UnresolveReviewThreadMutation, UnresolveReviewThreadMutationVariables>;
export const UpdateIssueCommentDocument = new TypedDocumentString(`
    mutation UpdateIssueComment($id: ID!, $body: String!) {
  updateIssueComment(input: {id: $id, body: $body}) {
    issueComment {
      id
    }
    now: issueComment {
      ...CommentItem
    }
  }
}
    fragment CommentItem on IssueComment {
  id
  author {
    __typename
    login
  }
  body
  createdAt
  lastEditedAt
  url
  isMinimized
  minimizedReason
  viewerCanUpdate
  viewerCanDelete
}`) as unknown as TypedDocumentString<UpdateIssueCommentMutation, UpdateIssueCommentMutationVariables>;
export const UpdatePullRequestReviewCommentDocument = new TypedDocumentString(`
    mutation UpdatePullRequestReviewComment($id: ID!, $body: String!) {
  updatePullRequestReviewComment(
    input: {pullRequestReviewCommentId: $id, body: $body}
  ) {
    pullRequestReviewComment {
      id
    }
    now: pullRequestReviewComment {
      ...ReviewComment
    }
  }
}
    fragment ReviewComment on PullRequestReviewComment {
  id
  author {
    __typename
    login
  }
  body
  state
  createdAt
  url
  isMinimized
  minimizedReason
  viewerCanUpdate
  viewerCanDelete
  commit {
    oid
  }
  originalCommit {
    oid
  }
  pullRequestReview {
    id
  }
}`) as unknown as TypedDocumentString<UpdatePullRequestReviewCommentMutation, UpdatePullRequestReviewCommentMutationVariables>;
export const ViewerDocument = new TypedDocumentString(`
    query Viewer {
  viewer {
    login
    databaseId
    name
    avatarUrl
  }
}
    `) as unknown as TypedDocumentString<ViewerQuery, ViewerQueryVariables>;
export const WrittenNowDocument = new TypedDocumentString(`
    query WrittenNow($owner: String!, $name: String!, $number: Int!, $ids: [ID!]!) {
  rateLimit {
    cost
    limit
    remaining
    used
    resetAt
  }
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      id
    }
  }
  nodes(ids: $ids) {
    __typename
    id
    ... on PullRequestReviewThread {
      ...ThreadFields
    }
  }
}
    fragment ThreadFields on PullRequestReviewThread {
  id
  path
  subjectType
  diffSide
  startDiffSide
  line
  startLine
  originalLine
  originalStartLine
  isOutdated
  isResolved
  viewerCanReply
  viewerCanResolve
  viewerCanUnresolve
}`) as unknown as TypedDocumentString<WrittenNowQuery, WrittenNowQueryVariables>;
export const YourReviewsDocument = new TypedDocumentString(`
    query YourReviews($owner: String!, $name: String!, $number: Int!, $login: String!) {
  rateLimit {
    cost
    limit
    remaining
    used
    resetAt
  }
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      reviews(author: $login, last: 20) {
        nodes {
          id
          state
          body
          submittedAt
          commit {
            oid
          }
        }
      }
    }
  }
}
    `) as unknown as TypedDocumentString<YourReviewsQuery, YourReviewsQueryVariables>;
export const YourVerdictsDocument = new TypedDocumentString(`
    query YourVerdicts($owner: String!, $name: String!, $number: Int!, $login: String!) {
  rateLimit {
    cost
    limit
    remaining
    used
    resetAt
  }
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      reviews(
        author: $login
        last: 20
        states: [APPROVED, CHANGES_REQUESTED, DISMISSED]
      ) {
        nodes {
          id
          state
        }
      }
    }
  }
}
    `) as unknown as TypedDocumentString<YourVerdictsQuery, YourVerdictsQueryVariables>;