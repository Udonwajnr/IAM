# Attribute-based access control

How policies limit when a permission can be used. Roles and permissions come first, and are described in [authorization architecture](authorization-architecture.md). This document covers what is added on top of them.

## Overview

A role answers "may developers update applications?". It cannot answer "only web applications, and only during office hours". A **policy** can. It looks at attributes of the person, the resource and the moment, and allows or denies.

Three rules explain most of the design:

1. **A policy never gives a permission.** Without the role, no policy helps.
2. **DENY always wins.** The order of policies makes no difference.
3. **What cannot be decided is refused.** A missing value, a broken policy or an error never gives access.

These operations are controlled by policies. All others are decided by roles alone, and a policy for one of them cannot be created, because it would look like a protection and do nothing.

| Operation                                               | Who       | Without a matching policy                         |
| ------------------------------------------------------- | --------- | ------------------------------------------------- |
| `applications:update`: rename an application            | Members   | **Refused**, for everyone, including owners       |
| `applications:manage-oauth`: OAuth settings and scopes  | Members   | Allowed by the role. Policies can only deny       |
| `applications:manage-secrets`, `applications:disable`   | Members   | Allowed by the role. Policies can only deny       |
| `end-users:update`, `end-users:suspend`                 | Members   | Allowed by the role. Policies can only deny       |
| `end-users:delete`, `end-users:reset-mfa`               | Members   | Allowed by the role. Policies can only deny       |
| `sso-connections:manage`: change, test, switch, delete  | Members   | Allowed by the role. Policies can only deny       |
| `profiles:read`: see the profile of a person in the app | End users | Allowed for your own, refused for everyone else's |

`end-users:suspend` includes reactivating, and `applications:disable` enabling. The three operations for OAuth also work on a disabled application, so that it can be corrected before it is used again. Renaming does not. The list is `OPERATIONS` in [operations.js](../apps/api/src/modules/authorization/operations.js).

## How ABAC extends RBAC

It is one engine, not two. `decide` in [access.js](../apps/api/src/modules/authorization/access.js) still compares permissions and is still the first step. `decideOnResource` in [decision.js](../apps/api/src/modules/authorization/decision.js) calls it, and continues only if the permission is there.

```mermaid
flowchart TD
    A[Authenticated request] --> B[Guard: does a role<br/>give the permission?]
    B -- No --> R403[403]
    B -- Yes --> C{Is the operation<br/>controlled by policies?}
    C -- No --> OK[Continue. Roles alone decide]
    C -- Yes --> D[Load the resource<br/>within the tenant]
    D --> E{Exists here<br/>and is usable?}
    E -- No --> R[Refused]
    E -- Yes --> F[Evaluate the active policies<br/>for this operation]
    F -- DENY --> R
    F -- ALLOW --> OK2[Allowed]
    F -- NOT_APPLICABLE --> G{What does the operation<br/>say without a policy?}
    G -- Restricts only --> OK2
    G -- Needs a policy --> R
    G -- Needs one unless owner --> H{Own resource?}
    H -- Yes --> OK2
    H -- No --> R
```

Policies **cannot override** any earlier step, because they are not looked at until those have passed: authentication, the separation of members and end users, organization, application, account status, permission, and the state of the resource. Rules that come after, such as the last owner of an organization, also stay in force.

## Control-plane ABAC

Control-plane policies apply to **members**, across their whole organization. They have no application, and the database enforces that.

For a change, everything happens in one transaction:

1. Lock the organization, and load the member's access again.
2. Load and lock the resource, by organization and ID.
3. Load the active policies for this action, and decide.
4. Make the change and write the audit event.

Changes to policies take the exclusive lock on the organization, and these operations the shared one, or for the OAuth settings and status of an application also the exclusive one. So a change is decided by the policies from either before or after, never by a mixture, and none can finish under a policy that has already been disabled.

`PATCH /organizations/:organizationId/applications/:applicationId` was added in this phase as the example of an operation that needs a policy. It changes the name only.

## Data-plane ABAC

Data-plane policies apply to **end users of exactly one application**. The same person in another application of the organization is not affected.

`GET .../applications/:applicationId/auth/profiles/:endUserId` is the example. An end user needs the application permission `profiles:read`, which the organization defines and gives through an application role. Then:

- Their own profile is allowed, unless a policy denies it.
- Any other profile needs an `ALLOW` policy, for example "people of the same team".
- Every refusal that depends on the resource is a 404, so trying IDs does not reveal who exists.

**Orders, invoices and other resources of a customer's application are not in IdentityHub**, so it cannot decide about them yet. The engine is ready for resources that belong to an application and an owner: unit tests prove it with an `orders` resource that exists only in the tests. What is missing is a way for an application to identify itself and be trusted to state the attributes of its own resources. That needs an identity for services, which [OAuth here does not have yet](oauth2-architecture.md#limitations).

## Policy data model

```mermaid
erDiagram
    Organization ||--o{ AuthorizationPolicy : "defines"
    Application |o--o{ AuthorizationPolicy : "is governed by"
    AuthorizationPolicy ||--o{ AuthorizationPolicyVersion : "was activated as"
    AuthorizationPolicyVersion |o--o| AuthorizationPolicy : "is in force for"

    AuthorizationPolicy {
        uuid id
        uuid organizationId
        uuid applicationId "only for DATA_PLANE"
        PolicyDomain domain
        varchar key "unique in the organization"
        varchar action
        PolicyStatus status
        PolicyEffect effect "of the draft"
        jsonb condition "of the draft"
        int revision
        uuid activeVersionId "only while ACTIVE"
    }
    AuthorizationPolicyVersion {
        uuid id
        uuid policyId
        int version
        PolicyEffect effect
        jsonb condition
        uuid activatedByUserId
    }
```

- **The policy holds the draft**, and its versions hold what has been in force. Decisions read versions only.
- **The organization always owns the policy.** An application is given exactly when the domain is `DATA_PLANE`. There is no policy for "all applications", and nothing is inherited.
- **Domain, application, action and key never change** after creation. A policy about something else is another policy.
- **The resource type** follows from the action, so it is returned by the API but not stored.
- **There is no priority.** With "DENY wins", it could not change any result.

PostgreSQL guarantees that the application belongs to the organization, that an active version belongs to its policy, that only an active policy has one, and that versions are never changed or deleted. See [database architecture](database-architecture.md).

## Condition schema

A condition is JSON. It is one comparison, or a group:

```json
{
  "all": [
    { "attribute": "subject.roles", "operator": "contains", "value": "developer" },
    {
      "any": [
        { "attribute": "resource.applicationType", "operator": "in", "value": ["WEB", "SPA"] },
        { "attribute": "resource.name", "operator": "starts_with", "value": "Test " }
      ]
    },
    { "not": { "attribute": "environment.dayOfWeekUtc", "operator": "gte", "value": 6 } }
  ]
}
```

| Form                                 | Met when                                                              |
| ------------------------------------ | --------------------------------------------------------------------- |
| `{ "all": [...] }`                   | Every condition is met                                                |
| `{ "any": [...] }`                   | At least one is met                                                   |
| `{ "not": {...} }`                   | The condition is not met                                              |
| `{ attribute, operator, value }`     | The comparison with a fixed value is true                             |
| `{ attribute, operator, valueFrom }` | The comparison with another attribute is true                         |
| `null`                               | Always. Leaving the condition out is an error, so it is never implied |

**It is data and never becomes code.** Attributes and operators are looked up in fixed lists. There is no `eval`, no generated function and no SQL made from it. There are no regular expressions, which could be made to run for a very long time.

Validation reports every problem with its path, such as `condition.all.0.operator`. It runs when a policy is stored, when it is activated, and before each evaluation. The last one matters when an operator or attribute has been removed from the code since.

## Attribute sources

| Source        | Attributes                                                                                          | Comes from                      |
| ------------- | --------------------------------------------------------------------------------------------------- | ------------------------------- |
| `subject`     | Members: `id`, `organizationId`, `status`, `roles`                                                  | Their membership, loaded again  |
|               | End users: also `applicationId`, `isEmailVerified`, `metadata.<key>`                                | Their account and current roles |
| `resource`    | `application`: `id`, `organizationId`, `name`, `applicationType`, `status`, `createdAt`             | The stored record               |
|               | `end_user`: `id`, `organizationId`, `status`, `isEmailVerified`, `createdAt`, `metadata.<key>`      | The stored record               |
|               | `profile`: the same, and `ownerId`                                                                  | The stored record               |
|               | `sso_connection`: `id`, `organizationId`, `name`, `protocol`, `providerType`, `status`, `createdAt` | The stored record               |
| `environment` | `time`, `hourUtc` (0 to 23), `dayOfWeekUtc` (1 is Monday, 7 is Sunday)                              | The clock of the server         |

- **Nothing comes from the request.** Bodies with extra fields are rejected, and a change is decided on the values stored before it.
- **`subject.roles` are role keys**, for narrowing a permission. They do not replace asking for one.
- **`metadata` is written by administrators.** End users cannot change their own. But **members with `end-users:update` can, and so influence data-plane decisions**. Give out that permission with this in mind.
- **Email, phone and names of end users are not available**, so policies do not fill up with personal data.
- **There is no attribute for a second factor.** Who needs one is decided by [policies of their own](mfa-architecture.md#policies), before a session exists, so a condition here could come too late or be forgotten.

## Resource attribute resolution

```mermaid
flowchart LR
    A[Verified principal:<br/>organization, application, person] --> C
    B[Resource ID<br/>from the path] --> C[Load by organization and ID]
    C -- Nothing --> R[Refused before<br/>any policy is read]
    C --> D{Same organization,<br/>and application if it has one?}
    D -- No --> R
    D -- Yes --> E{Usable?}
    E -- No --> R
    E -- Yes --> F[Copy the listed<br/>attributes only]
    F --> G[Context for the policies]
    H[Server clock] --> G
    A -- Current roles and account --> G
```

Each resource in `operations.js` states how it is loaded, which attributes policies may use and when it is usable. A column that is not listed cannot be reached, whatever a policy says. The record's tenant is compared with the principal's once more, even though the query already filtered by it.

**To add an operation:** add it to `OPERATIONS`, choose what happens without a policy, and call `requirePolicies` (members) or `authorizeOnResource` (end users) in the service. Leave an operation out when the same thing can be reached another way. A policy on reading one end user, for example, would not cover the list of them.

## Supported operators

| Operator                   | For                               | Compares with                       |
| -------------------------- | --------------------------------- | ----------------------------------- |
| `eq`, `neq`                | Text, number, true or false, date | A value of the same type            |
| `in`, `not_in`             | Text, number                      | A list with values of the same type |
| `contains`                 | A list of texts: has this item    | Text that is not empty              |
|                            | Text: has this part               | Text that is not empty              |
| `starts_with`, `ends_with` | Text                              | Text that is not empty              |
| `gt`, `gte`, `lt`, `lte`   | Number, date                      | A value of the same type            |
| `exists`, `not_exists`     | Anything                          | Nothing                             |

- **Values are never converted.** `"100"` is not `100`, and `1` is not `true`.
- **Text is compared exactly**, including capitals.
- **Dates** are ISO 8601 text with a time zone, such as `2026-12-30T08:00:00Z`.
- **`metadata` can be text, a number or true/false**, known only once there is a value. Dates in metadata are ordinary text.

### Missing values

A comparison has three possible results: true, false and **unknown**. It is unknown when a value is missing, null or of another type. Two missing values are not equal.

| Expression                | Result                                         |
| ------------------------- | ---------------------------------------------- |
| `not` unknown             | Unknown                                        |
| `all` with an unknown     | False if any other is false, otherwise unknown |
| `any` with an unknown     | True if any other is true, otherwise unknown   |
| `exists` on a missing one | False                                          |

Without this, `not (team = "red")` would be true for someone without a team, and an `ALLOW` with it would let them in.

## Evaluation algorithm

```mermaid
flowchart TD
    A[Active policies for this domain,<br/>organization, application and action] --> B[For each: is the rule valid?]
    B -- No, or an error --> I[INVALID]
    B -- Yes --> C[Evaluate the condition]
    C -- True --> M[MATCHED]
    C -- False --> N[NOT_MATCHED]
    C -- Unknown --> U[UNKNOWN]
    I & M & N & U --> D{Any INVALID?}
    D -- Yes --> X[DENY: INVALID_POLICY]
    D -- No --> E{Any DENY that is<br/>MATCHED or UNKNOWN?}
    E -- Yes --> Y[DENY: DENIED_BY_POLICY]
    E -- No --> F{Any ALLOW<br/>that is MATCHED?}
    F -- Yes --> Z[ALLOW: ALLOWED_BY_POLICY]
    F -- No --> W[NOT_APPLICABLE]
```

Every policy is evaluated, even when the first already decides, so an explanation is complete. The result has the decision, a reason, whether the permission was there, whether a policy matched, the ID and version of the deciding policies, and the time.

If policies cannot be loaded, the request fails with an error. It is not decided without them.

## Decision semantics

| Permission | Policies                                              | Operation needs a policy | Policies only restrict | Needs one unless owner |
| ---------- | ----------------------------------------------------- | ------------------------ | ---------------------- | ---------------------- |
| No         | Any                                                   | Refused                  | Refused                | Refused                |
| Yes        | None                                                  | Refused                  | Allowed                | Only your own          |
| Yes        | Some, none applies                                    | Refused                  | Allowed                | Only your own          |
| Yes        | `ALLOW` matches                                       | Allowed                  | Cannot be created      | Allowed                |
| Yes        | `DENY` matches, with or without an `ALLOW`            | Refused                  | Refused                | Refused                |
| Yes        | `DENY` is unknown                                     | Refused                  | Refused                | Refused                |
| Yes        | One is invalid                                        | Refused                  | Refused                | Refused                |
| Yes        | Any, but the resource is missing, foreign or unusable | Refused                  | Refused                | Refused                |

An `ALLOW` for an operation that roles already allow is rejected. People would expect it to limit the operation to what it describes, and it would not.

**Members** get a 403 that says whether a policy denied it or none allowed it, but not which. **End users** get a 404.

| Reason                 | Meaning                                         |
| ---------------------- | ----------------------------------------------- |
| `NO_ACCESS`            | Not an active member, or not an active end user |
| `MISSING_PERMISSION`   | No role gives the permission                    |
| `RESOURCE_NOT_FOUND`   | Does not exist in this tenant                   |
| `RESOURCE_NOT_ACTIVE`  | Exists, but is disabled or suspended            |
| `INVALID_POLICY`       | A policy could not be evaluated                 |
| `DENIED_BY_POLICY`     | A `DENY` applies                                |
| `NO_POLICY_ALLOWS`     | One is needed, and none matched                 |
| `ALLOWED_BY_POLICY`    | An `ALLOW` matched                              |
| `ALLOWED_BY_OWNERSHIP` | Their own resource, and no policy applies       |
| `ALLOWED_BY_ROLE`      | No policy restricts it                          |

## Policy precedence

1. An invalid policy refuses, because it may have been a `DENY`.
2. A `DENY` refuses.
3. An `ALLOW` allows.
4. The operation's own rule decides.

Exceptions to a `DENY` belong in its condition, not in another policy. That way a new `ALLOW`, by anyone, can never weaken an existing restriction.

**A `DENY` on an attribute that is often missing refuses more than expected.** "Deny if `important` is true" also applies to everyone who has no `important`. To leave them out, say so:

```json
{
  "all": [
    { "attribute": "resource.metadata.important", "operator": "exists" },
    { "attribute": "resource.metadata.important", "operator": "eq", "value": true }
  ]
}
```

## Versioning and activation

```mermaid
stateDiagram-v2
    [*] --> DRAFT: create
    DRAFT --> DRAFT: edit
    DRAFT --> ACTIVE: activate, makes version 1
    ACTIVE --> ACTIVE: edit, changes only the draft
    ACTIVE --> ACTIVE: activate, makes the next version
    ACTIVE --> DISABLED: disable
    DISABLED --> DISABLED: edit
    DISABLED --> ACTIVE: activate
    DRAFT --> [*]: delete
    DISABLED --> [*]: delete
```

- **An edit never changes a decision.** It changes the draft, and `activeVersion` in the response shows what is in force meanwhile.
- **Activating stores an immutable version**, with who did it. If the draft equals the latest version, that one is used again.
- **Disabling and activating apply to the next request.**
- **An active policy cannot be deleted**, so that a restriction is always lifted deliberately. Deletion hides the policy, keeps its versions and frees its key.
- **To return to an older version**, copy its effect and condition into the draft and activate that.
- **`revision` counts edits.** Send the one you have seen as `expectedRevision` when editing or activating, and you get `409 POLICY_CHANGED` if someone else was faster. Without it, you could activate a rule that you have not read.

## Policy administration security

| Endpoint, below `/organizations/:organizationId/policies` | Permission          |
| --------------------------------------------------------- | ------------------- |
| `GET /`, `GET /:policyId`, `GET /:policyId/versions`      | `policies:read`     |
| `POST /`, `POST /validate`                                | `policies:create`   |
| `PATCH /:policyId`                                        | `policies:update`   |
| `POST /:policyId/activate`                                | `policies:activate` |
| `POST /:policyId/disable`                                 | `policies:disable`  |
| `DELETE /:policyId`                                       | `policies:delete`   |
| `POST /evaluate`                                          | `policies:evaluate` |

Owners, administrators and security administrators have all of them. Developers can read policies. Viewers cannot, because policies show how an organization protects itself. End users cannot reach these endpoints.

- **Nobody gains a permission by writing a policy.** A security administrator can allow `applications:update` for everyone and still not do it, because their role does not have it.
- **Managing policies is decided by roles alone.** Otherwise one mistake could lock everyone out of correcting it.
- **So policies do not bind those who manage them.** Someone who may disable a policy can do so, act, and enable it again. The audit log shows it. To prevent it, give the permission to change policies and the permission they limit to different people.
- **Writing and activating are separate permissions**, so a custom role can require two people.
- **`POST /evaluate` explains a decision** for one member or end user and one resource. It runs the code of the real decision, takes IDs and no attributes, and changes nothing.

## Tenant isolation

- Policies are loaded by organization, domain, application and action together. For members, the application must be empty, and is not merely left out of the query.
- A policy, member, end user or resource of another organization gives the same answer as one that does not exist.
- An application of another organization is refused with `400 INVALID_APPLICATION`, and by a composite foreign key.
- Members and end users have separate evaluators. Neither accepts the principal of the other.

## Audit and evaluation logging

| Event                               | Recorded details                                                              |
| ----------------------------------- | ----------------------------------------------------------------------------- |
| `policy.created`                    | Key, domain, application, action, effect                                      |
| `policy.updated`                    | Key and scope, names of the changed fields, revision                          |
| `policy.validated`                  | Scope, and whether it was valid                                               |
| `policy.activated`                  | Key and scope, effect, version, and the version it replaced                   |
| `policy.disabled`                   | Key and scope, effect and version                                             |
| `policy.deleted`                    | Key and scope                                                                 |
| `application.updated`               | Old and new name                                                              |
| `authorization.denied`, by a policy | The action, resource, reason, and the ID and version of the deciding policies |

- **Conditions are left out**, because they may name people and events cannot be edited. The versions keep them.
- **Attribute values are never recorded**, neither in events nor in logs.
- **Refused changes by members are recorded. Allowed evaluations are not**: the change has its own event. Refused reads by end users are not recorded either, because one person could fill the log with them.
- **A refusal is recorded after the decision.** If recording fails, that is logged and the request is still refused.

## Performance and limits

| Limit                                    | Value |
| ---------------------------------------- | ----- |
| Comparisons and groups in one condition  | 50    |
| Levels of nesting                        | 5     |
| Items in a list                          | 100   |
| Characters in a text                     | 500   |
| Policies in an organization, not deleted | 200   |

- An operation with policies costs **one query more**, on an index of organization and action. The versions are loaded with it, so there is no query for each policy.
- Evaluation is in memory, without input or output. The limits bound its time, so no timer is needed.
- **There is no cache.** A policy that was just disabled must not allow one more request, and nothing shows a need for one. If measurements do, key it by version and clear it in the transaction that changes the policy.

## Known limitations

- **A policy cannot tell a client from a person.** Policies apply to members and end users. What a client may do is limited by [scopes](oauth2-architecture.md#scopes).
- **Few operations are controlled by policies.** Each needs its attributes and its rule for "no policy" thought through.
- **Resources of customers' applications cannot be evaluated yet**, as explained [above](#data-plane-abac).
- **After this phase, nobody can rename an application until a policy allows it.** No policy is created automatically. The endpoint is new, so nothing that worked before is affected.
- **Lists are not filtered by policies.** That is why no operation that lists can be controlled by one.
- **`requireCoverage` compares permissions only.** Someone can grant a role with a permission that a policy limits for them. The policy then applies to the other person as well, on their own attributes.
- **Policies cannot see the new values of a change**, only the stored ones.
- **Times are in UTC**, without time zones or holidays.
- **Audit events of validation can be numerous**, limited only by the general rate limit.

## Future extensions

- **Decisions for customers' applications**: an endpoint where an application, identified by the client credentials grant once it exists, asks about its own resources.
- **More attributes** when they exist, such as how someone signed in and whether with several factors.
- **More operations**, one at a time, each with a stated answer for "no policy".
- **Testing a draft** against past or sample requests before activating it. `decideOnResource` already takes policies from its caller.

Not planned: a policy language, executable expressions, or an external engine such as OPA or Cedar.
