# KOHRA AWS runbook

Every AWS step for KOHRA, in the order Shreyas runs them. The agent writes these steps and never runs them. Everything KOHRA runs in **Asia Pacific (Mumbai), `ap-south-1`**: the stage schema accepts no other region, and in the AWS console check the region menu (top right) says Mumbai before any step, because the console remembers the last region you used. All commands use profile `kohra` and region `ap-south-1`; run them from the repo root on Node 22 unless a step says otherwise. CDK commands use the repo's own CDK (`pnpm --filter @kohra/infra exec cdk ...`), so a global `aws-cdk` is not needed.

Placeholders: `<ACCOUNT_ID>` is the 12-digit account ID. Type the digits in place of the whole placeholder, angle brackets included (zsh reads `<` as a file redirect). Never commit it; `stages/*.json` holds public IDs only. Paste commands without trailing `# comments`; zsh passes them as arguments unless `setopt interactivecomments` is on.

---

## S-00 Laptop access (BP 3 steps 1 to 3), once

Gives the laptop short-lived credentials through IAM Identity Center (single sign-on) under the profile name `kohra`. No access keys are created or stored.

0. **Root, once.** If only the root login exists: sign in as root, add MFA to root (account menu, Security credentials, Assign MFA device), and turn on IAM access to billing (account menu, Account, "IAM user and role access to Billing information", Edit, Activate). Never create root access keys. Do steps 1 to 5 as root; from step 6 on use the Identity Center user and leave root alone.
1. **Console, Mumbai region.** Top-right region menu: Asia Pacific (Mumbai) `ap-south-1`. Billing and Cost Management, Credits: confirm the credits are there. Budgets, Create budget, monthly cost budget, alerts at US$10 and US$25, credits excluded from the calculation (BP 3 step 1).
2. **Enable IAM Identity Center** (in ap-south-1): search "IAM Identity Center", Enable (with AWS Organizations; it creates an organization with this account as the management account). Settings: note the **AWS access portal URL** (`https://d-xxxxxxxxxx.awsapps.com/start` or similar).
3. **Your user:** Users, Add user: username `shreyas`, your email. Accept the email invitation, set a password, register MFA.
4. **Permission set:** Permission sets, Create, Predefined, `AdministratorAccess`; session duration 8 hours.
5. **Assign:** AWS accounts, select the account, Assign users or groups: `shreyas` with `AdministratorAccess`.
6. **Laptop:** `aws --version` (must be `aws-cli/2.x`; otherwise `brew install awscli`). Then `aws configure sso` with: SSO session name `kohra`; SSO start URL = the portal URL; SSO region `ap-south-1`; registration scopes: press Enter for the default; approve in the browser; pick the account and `AdministratorAccess`; default client region `ap-south-1`; output format `json`; profile name `kohra`.
7. **Verify:** `aws sts get-caller-identity --profile kohra`. Expected: JSON with `"Account": "<12 digits>"` and an `Arn` containing `AWSReservedSSO_AdministratorAccess`. That `Account` value is the `<ACCOUNT_ID>` used below.

Daily use: when credentials expire (after the session duration), run `aws sso login --profile kohra`.

Cost: Identity Center and Organizations are free. Teardown: delete the assignment, permission set and user in Identity Center.

---

## S-01 Repo and CI: bootstrap, CI stack, GitHub variable

Covers BP 3 steps 4 to 6 and TD 15.1 (CI stack), TD 15.3, TD 15.4.

### 0. Sign in

```sh
aws sso login --profile kohra
aws sts get-caller-identity --profile kohra --region ap-south-1
```

Expected: JSON with your `Account` and an `Arn` containing `AWSReservedSSO_AdministratorAccess`.

### 1. Bootstrap CDK (once per account and region)

```sh
pnpm --filter @kohra/infra exec cdk bootstrap aws://<ACCOUNT_ID>/ap-south-1 \
  --profile kohra -c stage=dev --tags project=kohra --tags stage=shared
```

Expected output ends with: `✅  Environment aws://<ACCOUNT_ID>/ap-south-1 bootstrapped.`

Verify:

```sh
aws cloudformation describe-stacks --stack-name CDKToolkit \
  --profile kohra --region ap-south-1 --query 'Stacks[0].StackStatus' --output text
```

Expected: `CREATE_COMPLETE` (or `UPDATE_COMPLETE`).

While here (BP 3 step 4), check the IoT endpoint is the ATS one; the value goes into `stages/dev.json` later (S-03/S-04), not now:

```sh
aws iot describe-endpoint --endpoint-type iot:Data-ATS --profile kohra --region ap-south-1
```

Expected: `{"endpointAddress": "<prefix>-ats.iot.ap-south-1.amazonaws.com"}`.

Cost: the bootstrap stack creates an S3 staging bucket, an empty ECR repository, an SSM parameter and IAM roles. Monthly: under US$0.01 (a few MB of templates and assets in S3; empty ECR and IAM are free). Hackathon (3 days): about US$0.00.

### 2. Deploy the CI stack (`KohraCi`)

```sh
pnpm --filter @kohra/infra exec cdk deploy Ci -c stage=dev --profile kohra
```

CDK shows the IAM changes (an OIDC provider for `token.actions.githubusercontent.com` and the role `kohra-github-deploy`) and asks `Do you wish to deploy these changes (y/n)?`. Check that the role's `sub` condition uses GitHub's ID-based form, for example `repo:shreyasbs31@*/winter-hacks@*:*` (tokens look like `repo:owner@ownerId/repo@repoId:ref:refs/heads/main`, not `repo:owner/repo:...`), then answer `y`.

Expected output ends with:

```
 ✅  Ci (KohraCi)
Outputs:
Ci.DeployRoleArn = arn:aws:iam::<ACCOUNT_ID>:role/kohra-github-deploy
```

If it fails with `Provider with url https://token.actions.githubusercontent.com already exists`, the account already has a GitHub OIDC provider. Stop and tell the agent; the stack must then import the existing provider instead of creating one.

Verify:

```sh
aws iam get-role --role-name kohra-github-deploy --profile kohra \
  --query 'Role.AssumeRolePolicyDocument.Statement[0].Condition' --output json
aws iam list-role-policies --role-name kohra-github-deploy --profile kohra
```

Expected: the condition holds exactly `"token.actions.githubusercontent.com:aud": "sts.amazonaws.com"` and `"token.actions.githubusercontent.com:sub": "repo:shreyasbs31/winter-hacks:ref:refs/heads/main"`; one inline policy whose only action is `sts:AssumeRole` on `cdk-hnb659fds-*` roles.

Cost: IAM roles and OIDC providers are free. Monthly US$0.00; hackathon US$0.00.

The stack is account-level (one GitHub OIDC provider per account), tagged `project=kohra`, `stage=shared`. `deploy-dev` and `deploy-demo` re-deploy it unchanged with `--all`.

### 3. Give GitHub the role ARN (a repository variable, not a secret)

```sh
gh variable set KOHRA_DEPLOY_ROLE_ARN --repo shreyasbs31/winter-hacks \
  --body "arn:aws:iam::<ACCOUNT_ID>:role/kohra-github-deploy"
gh variable list --repo shreyasbs31/winter-hacks
```

Expected: `KOHRA_DEPLOY_ROLE_ARN` listed. Use a repository variable, not a GitHub environment: an environment changes the OIDC subject to `repo:...:environment:<name>` and the role would refuse it. Until this variable exists, the deploy workflows skip their deploy job, so merges before this step stay green.

### 4. First automatic deploy

Merge the S-01 pull request to `main`. In GitHub Actions, `deploy-dev` runs `cdk deploy --all -c stage=dev`; with only the CI stack in the app it reports `KohraCi (no changes)`.

Verify: the `deploy-dev` run is green and its log shows `Assuming role arn:aws:iam::<ACCOUNT_ID>:role/kohra-github-deploy`.

### Teardown (after the hackathon, once every other KOHRA stack is destroyed)

```sh
gh variable delete KOHRA_DEPLOY_ROLE_ARN --repo shreyasbs31/winter-hacks
pnpm --filter @kohra/infra exec cdk destroy Ci -c stage=dev --profile kohra
# Bootstrap last; its staging bucket is retained by design and must be emptied first
aws s3 rb s3://cdk-hnb659fds-assets-<ACCOUNT_ID>-ap-south-1 --force --profile kohra --region ap-south-1
aws cloudformation delete-stack --stack-name CDKToolkit --profile kohra --region ap-south-1
```

### Values to paste back to the agent

- Whether `cdk bootstrap` and `cdk deploy Ci` succeeded (paste the last lines if not).
- The IoT ATS endpoint host (public; goes into `stages/dev.json` in S-03/S-04).
- Not needed: the role ARN and account ID stay out of the repo (the ARN lives only in the GitHub variable).

---

## Muhir: Identity Center, GitHub, sandbox (BP 3 step 2)

**Muhir-facing guide:** share [MUHIR_ONBOARDING.md](./MUHIR_ONBOARDING.md) with him directly (no Shreyas steps in that file).

**Safety model:** **`KohraDeveloper`** = **PowerUserAccess** + boundary [`kohra-developer-permission-boundary.json`](./kohra-developer-permission-boundary.json) + inline CDK/IoT/Logs. Any-stage CDK deploy; not admin, not **`kohra-github-deploy`**. PR + one approval on **`main`**.

### Shreyas console checklist (in order)

1. **IAM** → Policies → create **`KohraDeveloperBoundary`** from `kohra-developer-permission-boundary.json`.
2. **Identity Center** → Permission sets → **`KohraDeveloper`**: attach **PowerUserAccess**, boundary **KohraDeveloperBoundary**, session 8 h.
3. **Inline policy on that permission set** (`KohraDeveloperInline`):

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "CdkBootstrapDeploy",
      "Effect": "Allow",
      "Action": "sts:AssumeRole",
      "Resource": "arn:aws:iam::<ACCOUNT_ID>:role/cdk-hnb659fds-*"
    },
    {
      "Sid": "IotMqttTestClient",
      "Effect": "Allow",
      "Action": ["iot:Connect", "iot:Subscribe", "iot:Receive", "iot:Publish"],
      "Resource": "*"
    },
    {
      "Sid": "LogsInsights",
      "Effect": "Allow",
      "Action": ["logs:StartQuery", "logs:GetQueryResults"],
      "Resource": "*"
    }
  ]
}
```

4. **Users** → **`muhir`** + email (invitation sent).
5. **After user exists — assign (do not skip):** **AWS accounts** → account `<ACCOUNT_ID>` → **Assign users** → **`muhir`** → permission set **`KohraDeveloper`** → **Submit** → wait **Provisioned**.
6. **Identity Center** → **Settings** → copy **access portal URL** for Muhir.
7. **GitHub:** `gh api -X PUT repos/shreyasbs31/winter-hacks/collaborators/MUHIR_GITHUB_USERNAME -f permission=push`
8. **Branches:** protect **`main`** (PR required, 1 approval, no force-push).
9. Send Muhir: portal URL, GitHub invite, file **MUHIR_ONBOARDING.md** (or PDF/export).

### Verify

- Users → `muhir` → assignments show **KohraDeveloper** only.
- (Optional) Muhir confirms `aws sts get-caller-identity --profile kohra` after his laptop setup.

### After code has `Ci` termination protection

Local deploy (session must be fresh):

```sh
aws sso login --profile kohra
export AWS_PROFILE=kohra
pnpm --filter @kohra/infra exec cdk deploy Ci -c stage=dev --profile kohra
```

CloudFormation stack **KohraCi** → **Termination protection: On**. If CDK still cannot resolve the account, also run `export CDK_DEFAULT_ACCOUNT=$(aws sts get-caller-identity --profile kohra --query Account --output text)` before deploy.

---

## S-03 Identity and access

Creates the per-stage stack `Kohra-<stage>-Identity` (construct id `Identity`): Cognito user pool, identity pool, the driver, responder and admin roles, IoT policies `kohra-console-<stage>` and `kohra-admin-<stage>`, and on dev (and demo) the simulator role. TD 15.1, TD 16.2, TD 16.3. This stack does not create the IoT endpoint. Copy that from the command in S-01 step 1 (`aws iot describe-endpoint`).

A browser that connects and publishes is the AWS mode of `@kohra/iot-client` (S-05). This section cannot check that. It checks that the pools exist and that the driver role matches TD 16.2.

### 0. Sign in

```sh
aws sso login --profile kohra
aws sts get-caller-identity --profile kohra --region ap-south-1
```

Expected: JSON with your `Account` and an `Arn` containing `AWSReservedSSO_AdministratorAccess`.

### 1. Deploy `Identity` on dev

From the repo root, on Node 22. Do this before you merge: merging to `main` also deploys the stack, because `deploy-dev` runs `cdk deploy --all`. The workflow does not edit `stages/dev.json`. Deploying locally first is how you read the IAM prompt.

```sh
pnpm --filter @kohra/infra exec cdk deploy Identity -c stage=dev --profile kohra
```

CDK prints an IAM change summary and asks `Do you wish to deploy these changes (y/n)?`. Before you answer `y`, the summary should list these roles and nothing that grants a driver publish on `hz` or subscribe on `ops`:

- `kohra-driver-dev`: `iot:Connect` only on `client/${cognito-identity.amazonaws.com:sub}`; `iot:Publish` only on `topic/kohra/v1/dev/evt/*`, `topic/$aws/rules/kohra_evt_state_dev` and `topic/$aws/rules/kohra_ack_dev`; `iot:Subscribe` and `iot:Receive` only on `kohra/v1/dev/hz/*` and `kohra/v1/dev/state/*`.
- `kohra-responder-dev`: connect as its own identity; publish only `$aws/rules/kohra_revt_dev`; subscribe and receive `hz/*`, `state/*`, `ops/*` and `sim/*`.
- `kohra-admin-dev`: the responder rights, plus publish on `kohra/v1/dev/simctl`.
- `kohra-simulator-dev`: connect as `client/sim-*`; publish `evt/*`, the state rule, the ack rule and `sim/*`; subscribe and receive `hz/*`, `state/*` and `simctl`. No `ops`.

Also created, not IAM roles: user pool `kohra-users-dev` (groups `responders` and `admins`, self-sign-up off), app client `kohra-console-dev` (no secret), identity pool `kohra-identities-dev`, IoT policies `kohra-console-dev` and `kohra-admin-dev`. No IAM users and no access keys.

Answer `y` only if that matches. If a statement publishes `hz`, `state` or `ops` for the driver, answer `n` and tell the agent.

Expected output ends with:

```
 ✅  Identity (Kohra-dev-Identity)

Outputs:
Identity.IdentityPoolId = ap-south-1:<guid>
Identity.UserPoolId = ap-south-1_<id>
Identity.UserPoolClientId = <client id>
Identity.ConsoleIotPolicyName = kohra-console-dev
Identity.AdminIotPolicyName = kohra-admin-dev
```

### 2. Verify

```sh
aws cognito-identity describe-identity-pool --identity-pool-id <IdentityPoolId> \
  --profile kohra --region ap-south-1 --query 'AllowUnauthenticatedIdentities' --output text
aws cognito-idp describe-user-pool --user-pool-id <UserPoolId> \
  --profile kohra --region ap-south-1 \
  --query 'UserPool.{Name:Name,AdminOnly:AdminCreateUserConfig.AllowAdminCreateUserOnly}' --output json
aws cognito-idp list-groups --user-pool-id <UserPoolId> \
  --profile kohra --region ap-south-1 --query 'Groups[].GroupName' --output text
POLICY=$(aws iam list-role-policies --role-name kohra-driver-dev --profile kohra --query 'PolicyNames[0]' --output text)
aws iam get-role-policy --role-name kohra-driver-dev --policy-name "$POLICY" --profile kohra --region ap-south-1
aws iot get-policy --policy-name kohra-console-dev --profile kohra --region ap-south-1 --query 'policyDocument' --output text
aws iam get-role --role-name kohra-simulator-dev --profile kohra --region ap-south-1 --query 'Role.RoleName' --output text
```

Expected:

- Identity pool: `True`.
- User pool name `kohra-users-dev`, `AdminOnly` true.
- Groups `admins` and `responders`.
- Driver policy: one `iot:Connect` resource ending in `client/${cognito-identity.amazonaws.com:sub}`; three `iot:Publish` resources (the `evt/*` topic and the two `$aws/rules/...` topics); no `hz` in a publish resource; no `ops` in a subscribe resource.
- IoT policy `kohra-console-dev` exists. `kohra-admin-dev` is the same plus `simctl` (check it the same way with `--policy-name kohra-admin-dev`).
- `kohra-simulator-dev` exists.

### 3. Paste public ids into `stages/dev.json`

Replace the three nulls. Leave every other key as it is. Do not add the IoT policy names: the stage schema rejects unknown keys. Those names are `kohra-console-dev` and `kohra-admin-dev`; Muhir's iot-attach uses them as written.

```sh
aws iot describe-endpoint --endpoint-type iot:Data-ATS --profile kohra --region ap-south-1
```

| JSON key | Output |
| --- | --- |
| `identityPoolId` | `Identity.IdentityPoolId` |
| `userPoolId` | `Identity.UserPoolId` |
| `userPoolClientId` | `Identity.UserPoolClientId` |
| `iotEndpoint` | `endpointAddress` from describe-endpoint (the host only, no `https://`) |

Commit that file yourself when you want it on `main`. Until `userPoolId` is filled in, `create-responder` refuses to run.

### 4. Create one admin and check the group

Use a real inbox. The tool never prints the password. Cognito emails a temporary one. The word `run` is required: pnpm treats a bare `create` as `pnpm create`, which scaffolds an unrelated package and never calls Cognito.

```sh
AWS_PROFILE=kohra pnpm --filter @kohra/create-responder run create -- dev <email> admins
aws cognito-idp admin-list-groups-for-user --user-pool-id <UserPoolId> --username <email> \
  --profile kohra --region ap-south-1 --query 'Groups[].GroupName' --output text
```

Expected: the command prints `Created <email> in admins on dev. Cognito emailed a temporary password.` The query prints `admins`. A group other than `responders` or `admins` fails before any AWS call.

For a responder, the same command with `responders` as the last argument.

### Cost

Cognito identity pools, IAM roles and IoT policies have no charge. The user pool is the Lite plan; a handful of responder accounts sits inside the Lite free tier. Monthly: US$0. Hackathon: US$0. Confirm the current Lite free tier on the Cognito pricing page if you need a figure you can quote; this line is not a Pricing API quote. Mumbai prices can differ from US East, and US$0 does not depend on that.

### Teardown (dev)

This deletes the dev user pool, including every account `create-responder` made. Demo is different: the user pool and the identity pool are retained, and `cdk destroy` leaves them in the account. Delete those two in the Cognito console if you want them gone.

```sh
pnpm --filter @kohra/infra exec cdk destroy Identity -c stage=dev --profile kohra
```

### Values to paste back to the agent

- Whether `cdk deploy Identity` succeeded (last lines if not).
- The four values you put in `stages/dev.json` (`identityPoolId`, `userPoolId`, `userPoolClientId`, `iotEndpoint`). They are public ids.
- Whether `create-responder` created the user and `admin-list-groups-for-user` showed `admins`.
- Not needed: the temporary password. Do not paste it.

---

## S-04 Messaging

Creates the per-stage stack `Kohra-<stage>-Messaging` (construct id `Messaging`): the Kinesis stream `kohra-events-<stage>` and the five IoT rules of TD 5, each with its own role. TD 4 (S1), TD 5, TD 15.1, TD 16.3, decided Q4 and Q44. Every name carries the stage (TD 15.2). The TD 5 tables show them without it. `<suffix>` is the stage with `-` written as `_` (`dev` stays `dev`, `sbx-muhir` becomes `sbx_muhir`).

| Rule | Reads | Adds | Actions |
| --- | --- | --- | --- |
| `kohra_evt_fast_<suffix>` | `kohra/v1/<stage>/evt/+` | `sts` | Republish to `kohra/v1/<stage>/hz/${topic(5)}`, QoS 1 |
| `kohra_evt_stream_<suffix>` | `kohra/v1/<stage>/evt/+` | `did` = `clientid()`, `sts` | Kinesis, partition key `${home}` |
| `kohra_evt_state_<suffix>` | `$aws/rules/kohra_evt_state_<suffix>` | `did`, `sts` | Kinesis, partition key `${home}` |
| `kohra_ack_<suffix>` | `$aws/rules/kohra_ack_<suffix>` | `did`, `sts` | Kinesis, partition key `${home}` |
| `kohra_revt_<suffix>` | `$aws/rules/kohra_revt_<suffix>` | `sts` only | Republish to `kohra/v1/<stage>/hz/${gh5}`, QoS 1; Kinesis, partition key `${home}` |

There is no Lambda, no consumer and no queue (those come with S-07), no rule error action and no CloudWatch Logs action (Q17). Choices the TD leaves open are OPEN_QUESTIONS Q47.

Smoke test: S-07 adds `tools/smoke`. `deploy-dev` runs it, and the script exits 0 immediately on GitHub Actions because the deploy role cannot publish or subscribe (Q47, Q50). The live state-topic check is the S-07 section, on a laptop, after `Hazard` is deployed. The S-04 check below is still the manual IoT console check that a STOPPED reaches `hz` and the stream.

Placeholders in this section are in angle brackets. In zsh a raw `<` is a redirect, so type the real value (for example `dev`) in place of the whole placeholder.

### 0. Sign in

```sh
aws sso login --profile kohra
aws sts get-caller-identity --profile kohra --region ap-south-1
```

### 1. Deploy `Messaging` on dev

From the repo root, on Node 22, before you merge (merging runs `deploy-dev`, which is `cdk deploy --all`, so local first is how you read the IAM prompt).

```sh
pnpm --filter @kohra/infra exec cdk deploy Messaging -c stage=dev --profile kohra
```

CDK prints an IAM change summary and asks `Do you wish to deploy these changes (y/n)?`. Answer `y` only if it lists exactly these five roles, each trusting `iot.amazonaws.com`, and nothing else:

- `kohra-rule-fast-dev`: `iot:Publish` on `arn:aws:iot:ap-south-1:<ACCOUNT_ID>:topic/kohra/v1/dev/hz/*` only.
- `kohra-rule-stream-dev`, `kohra-rule-state-dev`, `kohra-rule-ack-dev`: `kinesis:ListShards`, `kinesis:PutRecord`, `kinesis:PutRecords` on the `kohra-events-dev` stream ARN only.
- `kohra-rule-revt-dev`: the same three Kinesis actions on `kohra-events-dev`, plus `iot:Publish` on `topic/kohra/v1/dev/hz/*`.

No new IAM users, no access keys, no KMS key, no `iot:Subscribe`, no `iot:RetainPublish`, no publish on `evt`, `state`, `ops` or `simctl`, and no change to `kohra-driver-dev` or any Identity role. If anything else appears, answer `n` and tell the agent.

Expected output ends with:

```
 ✅  Messaging (Kohra-dev-Messaging)

Outputs:
Messaging.StreamArn = arn:aws:kinesis:ap-south-1:<ACCOUNT_ID>:stream/kohra-events-dev
Messaging.StreamName = kohra-events-dev
```

These outputs are not stage-file keys. Do not paste them into `stages/dev.json`.

### 2. Verify

```sh
aws kinesis describe-stream-summary --stream-name kohra-events-dev --profile kohra --region ap-south-1
aws iot get-topic-rule --rule-name kohra_evt_fast_dev --profile kohra --region ap-south-1
aws iot get-topic-rule --rule-name kohra_evt_stream_dev --profile kohra --region ap-south-1
aws iot get-topic-rule --rule-name kohra_evt_state_dev --profile kohra --region ap-south-1
aws iot get-topic-rule --rule-name kohra_ack_dev --profile kohra --region ap-south-1
aws iot get-topic-rule --rule-name kohra_revt_dev --profile kohra --region ap-south-1
```

Expected:

- Stream: `StreamStatus` `ACTIVE`, `StreamModeDetails.StreamMode` `PROVISIONED`, `OpenShardCount` 2, `RetentionPeriodHours` 24, `EncryptionType` `KMS` with `KeyId` `alias/aws/kinesis`, `ConsumerCount` 0.
- Every rule: `awsIotSqlVersion` `2016-03-23`, `ruleDisabled` false, no `errorAction`.
- `kohra_evt_fast_dev`: `sql` is `SELECT *, timestamp() as sts FROM 'kohra/v1/dev/evt/+'`; one `republish` action to `kohra/v1/dev/hz/${topic(5)}` with `qos` 1; no `kinesis` action.
- `kohra_evt_stream_dev`: `SELECT *, clientid() as did, timestamp() as sts FROM 'kohra/v1/dev/evt/+'`; one `kinesis` action, `streamName` `kohra-events-dev`, `partitionKey` `${home}`.
- `kohra_evt_state_dev` and `kohra_ack_dev`: the same SELECT, FROM `'$aws/rules/kohra_evt_state_dev'` and `'$aws/rules/kohra_ack_dev'`; one `kinesis` action each.
- `kohra_revt_dev`: `SELECT *, timestamp() as sts FROM '$aws/rules/kohra_revt_dev'` (no `clientid`); a `republish` to `kohra/v1/dev/hz/${gh5}` with `qos` 1 and a `kinesis` action with `partitionKey` `${home}`.

### 3. Live check (manual, IoT console)

Until S-05 no phone can connect to dev, so nothing listens on these tiles except you. The tile is `ttnfv` from the TD 5 example. The fixed smoke tile of Q25 is not chosen yet.

1. AWS IoT console with the region menu on **Asia Pacific (Mumbai) ap-south-1** (the MQTT test client connects to the selected region's broker; in any other region you see nothing), **MQTT test client**, **Subscribe to a topic**: `kohra/v1/dev/hz/#`.
2. **Publish to a topic** `kohra/v1/dev/evt/ttnfv` with this payload (the TD 5 STOPPED example with `flags.sim` true):

```json
{"v":1,"hz":"01JFX7Q8M3K2W9V4T6R1Y5Z0AB","seq":1,"ref":null,"home":"ttnfv","type":"STOPPED","t":1766030400123,"gh5":"ttnfv","pos":{"lat":28.07121,"lon":77.03452,"acc":6.5},"spd":0.4,"spdBefore":22.1,"hdg":184.0,"road":{"way":123456789,"dir":1,"cls":"motorway","layer":0,"s":1534.2,"name":"Delhi-Mumbai Expressway"},"prof":"HEAVY","decel":4.2,"flags":{"noMotion":false,"noMount":false,"gradual":false,"fog":true,"sim":true,"test":false},"app":"1.1.0"}
```

   Expected within 3 s: one message on `kohra/v1/dev/hz/ttnfv`, the same payload plus `sts`, and no `did`.

3. **Publish to a topic** `$aws/rules/kohra_revt_dev` with this TEAM_ON (the contracts test sample):

```json
{"v":1,"id":"01JFX9A1B2C3D4E5F6G7H8J9K0","type":"TEAM_ON","t":1766030400123,"gh5":"ttnfv","home":"ttnfv","pos":{"lat":28.07,"lon":77.03},"road":{"way":123456789,"dir":1,"cls":"motorway","layer":0,"s":1500,"name":null},"note":"Ambulance on site","until":1766037600123}
```

   Expected: one message on `kohra/v1/dev/hz/ttnfv`, the payload plus `sts`, and no `did`.

4. Both records in the stream. Run in a terminal (the record sits on whichever shard `ttnfv` hashes to; if a shard prints nothing on the first try, run the loop again):

```sh
for s in shardId-000000000000 shardId-000000000001; do
  IT=$(aws kinesis get-shard-iterator --stream-name kohra-events-dev --shard-id $s \
    --shard-iterator-type TRIM_HORIZON --profile kohra --region ap-south-1 \
    --query ShardIterator --output text)
  for d in $(aws kinesis get-records --shard-iterator "$IT" --profile kohra --region ap-south-1 \
    --query 'Records[].Data' --output text); do echo "$d" | base64 -d; echo; done
done
```

   Expected: the STOPPED with `sts` and a `did` (the MQTT test client's client id), and the TEAM_ON with `sts` and no `did`.

### Cost

TD 19.2 figure, not a Pricing API quote: 2 provisioned shards at about US$0.015 per shard-hour, about US$2.90 for 96 hours (about US$22 for a full month if left running). TD 19.1 marks the Kinesis price as approximate for ap-south-1. IoT rules and republishes for a handful of test messages sit in the free tier.

### Teardown (dev)

```sh
pnpm --filter @kohra/infra exec cdk destroy Messaging -c stage=dev --profile kohra
```

This deletes the stream (with any records in it), the five rules and their roles, on every stage including demo. It does not touch the Identity stack or the user pool.

### Values to paste back to the agent

- Whether `cdk deploy Messaging` succeeded (last lines if not), and whether the IAM summary matched.
- Whether the stream summary and the five rules matched step 2.
- Whether steps 3 and 4 of the live check showed what was expected (paste the `hz` messages; they hold no device id).

---

## S-05 IoT client (AWS mode)

The AWS mode of `@kohra/iot-client` (TD 12.4, decided Q27). It is used when the stage file has no `brokerUrl`: Cognito GetId (once; the browser keeps the identity id in IndexedDB) and GetCredentialsForIdentity, a SigV4-presigned `wss://<iotEndpoint>/mqtt` (service `iotdevicegateway`, only `host` signed, the session token appended after the signature), and mqtt.js with client id = identity id. Before every socket open, first connect and every reconnect, it refreshes credentials when they are within 5 minutes of expiry and presigns again. A stage with `brokerUrl` (`local`) still uses aedes exactly as before. Choices the TD leaves open are OPEN_QUESTIONS Q48.

Nothing to deploy. S-05 changes no stack, and merging should show `deploy-dev` with no changes to Ci, Identity or Messaging. These checks use no AWS CLI and no AWS profile. The browser and Node connect as anonymous drivers through the `kohra-identities-dev` identity pool, exactly as a phone will.

**Do not set `AWS_PROFILE` for these checks.** The client never reads it, or any access key or `~/.aws` file. That is deliberate (an NFR-07 unit test proves it). Leave the profile unset anyway, so the Node check runs the same way a phone does. If your shell exports one, run `unset AWS_PROFILE` in that terminal first.

Placeholders in this section are in angle brackets. In zsh a raw `<` is a redirect, so type the real value in place of the whole placeholder.

Any AWS console step below starts with the region menu (top right) on **Asia Pacific (Mumbai) ap-south-1**. The IoT MQTT test client only sees the broker of the selected region.

### 0. Before you start

From the repo root:

```sh
export PATH=/usr/local/bin:$PATH
node -v
pnpm install
```

Expected: `v22.x`. `pnpm install` finishes without errors.

### 1. Desktop Chrome

```sh
pnpm --filter @kohra/iot-client dev
```

Open `http://localhost:5174` in Chrome. This is a dev-only page in `packages/iot-client/dev`. Port 5173 is kept for the drive app (TD 12.6).

Expected within a few seconds:

- **Status** goes `connecting`, then `connected` (green).
- **Identity id** shows `ap-south-1:<guid>`. It is not a secret.
- **Subscribed** lists `kohra/v1/dev/hz/ttnfv, kohra/v1/dev/state/ttnfv`. These are the only two filters. No wildcard, because the driver role does not allow one.
- **Error** says `none`.

Then:

1. Reload the page. The identity id is the same.
2. Click **Connect**. Status briefly shows `disconnected` and `connecting`, then `connected` again. The identity id is still the same, and no new identity is created.
3. Click **Publish STOPPED (flags.sim)**. That sends the TD 5 STOPPED example with `flags.sim` true to `kohra/v1/dev/evt/ttnfv`. Expected under **Last message**: topic `kohra/v1/dev/hz/ttnfv`; check `HzPayload valid; sts present; did absent`; the body has `"sim": true` and an `sts`.

The page publishes nothing on load. Only that button publishes.

### 2. iPhone Safari

Keep step 1's terminal running. In a second terminal, from the repo root:

```sh
pnpm tunnel
```

If zsh says `cloudflared: command not found`, run `brew install cloudflared` and try again. The command prints an address like `https://<words>.trycloudflare.com`. Open that address in Safari on the iPhone. A LAN address over plain http (`http://192.168.x.x:5174`) does not work, and neither does `localhost`. Use the trycloudflare address.

Expected: the same as step 1. The identity id differs from Chrome's, because each browser is its own anonymous identity. Reload: same id as before on this phone. **Publish STOPPED** comes back on `hz` with `sts` and no `did`.

The tunnel address changes every time `pnpm tunnel` starts. Stop it with Ctrl-C when you are done.

### 3. Forced reconnect (FR-RES-05)

With the page connected (Chrome or iPhone), turn Wi-Fi off, wait about 10 seconds, and turn it back on. On the iPhone use Airplane mode, because with Wi-Fi off it may stay connected over mobile data.

Expected in **Status history**: `reconnecting`, then `connected (x s after the drop)`. FR-RES-05 is at most 20 seconds after the network returns. Backoff is 1, 2, 4, 8, then 15 s, each ±20 %. The drop itself may only be noticed after the 30 s keep-alive if the operating system does not close the socket at once, so time it from the moment the network comes back. The identity id is unchanged. Press **Publish STOPPED** once more. It arrives, which shows the subscriptions came back.

### 4. Node

In any terminal, from the repo root, with no AWS profile:

```sh
pnpm --filter @kohra/iot-client node-check
```

It loads `stages/dev.json` with `loadStageConfig('dev')`, connects with `createIotClient`, subscribes to the same two `ttnfv` topics, prints the identity id, and disconnects. It never publishes, and no workflow runs it. Expected output:

```
status: connecting
status: connected
identity id: ap-south-1:<guid>
subscribed: kohra/v1/dev/hz/ttnfv, kohra/v1/dev/state/ttnfv
status after subscribe: connected
status: disconnected
```

Exit code 0. In Node the identity id lives only in memory (provisional Q48), so every run creates a new anonymous identity in the pool. Identities cost nothing.

### 5. Two-hour soak (BP 4 done-when)

Leave the Chrome page from step 1 open for 2 hours with the laptop on power. Run `caffeinate -dims` in a spare terminal so the Mac does not sleep, and stop it with Ctrl-C afterwards. Force 3 or 4 reconnects spread over the two hours, as in step 3. You do not have to watch in between.

Expected at the end: status `connected`; each drop in **Status history** followed by `connected` within 20 s of the network returning; the same identity id; one more **Publish STOPPED** comes back on `hz`. Cognito credentials last about one hour, so the soak crosses at least one expiry. The next reconnect after that fetches new credentials and looks no different on the page. If **Error** shows anything, paste it.

### Optional: see the client id in the stream

This shows the client id equals the identity id. With the AWS CLI, after a **Publish STOPPED** from the page, run the S-04 step 4 loop (it uses `--profile kohra --region ap-south-1`). The STOPPED record in `kohra-events-dev` has `did` equal to the identity id the page shows. The record also holds the TD 5 example position, not yours.

### If a connect fails (BP 9 checklist, in this order)

- **Error starts `could not get Cognito credentials`**: the Cognito call failed before any socket opened. Rerun the S-03 step 2 check of `AllowUnauthenticatedIdentities` (expect `True`), and check `identityPoolId` in `stages/dev.json`.
- **Error starts `could not connect to wss://...`** (Node adds `Unexpected server response: 403`): check these in order.
  1. Token appended after the signature. In Chrome DevTools, Network, WS, the request URL ends with `X-Amz-Security-Token=...` after `X-Amz-Signature=...`. Do not paste or share that URL: it holds a session token that works for up to an hour.
  2. Service name. `X-Amz-Credential` in that URL ends `/ap-south-1/iotdevicegateway/aws4_request`.
  3. Client id equal to the identity id. The NFR-07 unit tests prove the client sends it. The optional stream check above shows it live.
  4. The driver role. Rerun the S-03 step 2 `get-role-policy` commands for `kohra-driver-dev` (`--profile kohra --region ap-south-1`). If it differs from the S-03 list, stop and tell the agent; do not edit the policy.
  5. The phone's clock. Settings, General, Date & Time, Set Automatically on. A clock more than a few minutes off makes the signature invalid.

  Only after all five check out does anyone consider Amplify PubSub (BP 9). The agent does not add it.

### Cost

Cognito identity pools have no charge. A few hours of one or two connections and a handful of messages are a negligible share of the AWS IoT Core connectivity and messaging prices. Monthly: about US$0. This is not a Pricing API quote.

### Values to paste back to the agent

- Chrome: connected yes or no, identity id, same after reload, STOPPED came back with `sts` and no `did`.
- iPhone Safari over the tunnel: the same four answers.
- Forced reconnect: the seconds shown after `connected` in Status history.
- Node: the output of `node-check` (the identity id is fine to paste).
- Soak: whether it was still connected after 2 hours, and any Error text.
- Not needed, and never paste: the WebSocket URL from DevTools.

---

## S-07 Hazard Service

Creates the per-stage stack `Kohra-<stage>-Hazard` (construct id `Hazard`): tables `kohra-hazards-<stage>` and `kohra-devices-<stage>`, Lambda `kohra-hazard-<stage>` reading `kohra-events-<stage>`, queue `kohra-hazard-dlq-<stage>`, and bus `kohra-bus-<stage>`. The Sweeper is not in this stack (S-08). Messaging must already exist; the Hazard stack is ordered after it. Region ap-south-1. No new value is pasted into `stages/*.json`.

### 0. Sign in

The Hazard stack takes its account from the `kohra` session. An expired session synths the template and then stops with `Unable to resolve AWS account to use`. Nothing is created.

```sh
aws sso login --profile kohra
aws sts get-caller-identity --profile kohra --region ap-south-1
export AWS_PROFILE=kohra
export CDK_DEFAULT_ACCOUNT=$(aws sts get-caller-identity --profile kohra --region ap-south-1 --query Account --output text)
```

The identity command should print `"Account"` and an `Arn` containing `AWSReservedSSO_AdministratorAccess`. Do not paste that JSON into chat.

### 1. Deploy `Hazard` on dev

From the repo root, on Node 22, before you merge. Merging runs `deploy-dev`, which is `cdk deploy --all`.

```sh
export PATH=/usr/local/bin:$PATH
pnpm --filter @kohra/infra exec cdk deploy Hazard -c stage=dev --profile kohra
```

This also checks Messaging, because Hazard reads that stream. Messaging should report no changes. The `addDependency` warning is the same one the other stacks already print. It does not change the deploy.

Answer `y` only if the IAM change is the Hazard function's role and nothing else: read/write on the two new tables, `events:PutEvents` on `kohra-bus-dev`, `iot:Publish` on `kohra/v1/dev/state/*` and `kohra/v1/dev/ops/clusters`, and `iot:RetainPublish` on `kohra/v1/dev/state/*` only. No publish on `hz`, `evt` or `simctl`. No new user, no access key. If anything else appears, answer `n`.

Expected outputs (not stage-file keys):

```
HazardsTable = kohra-hazards-dev
DevicesTable = kohra-devices-dev
BusName = kohra-bus-dev
```

### 2. Smoke on a laptop

This uses a Cognito driver identity, the same way a phone does. It does not use the deploy role. It publishes one simulated STOPPED on tile `tdbmz` (Arabian Sea, 16.5 N, 68.2 E), waits until that hazard is in the retained tile state, then publishes RESUMED.

```sh
export PATH=/usr/local/bin:$PATH
pnpm --filter @kohra/smoke run smoke -- --stage dev
```

Expected: exit 0, and a line `STOPPED <id> on kohra/v1/dev/state/tdbmz within 3000ms, then resumed`. The first deploy can be cold and miss 3 seconds; run it once more before treating a timeout as a product failure. A timeout still attempts RESUMED when the STOPPED was seen.

`deploy-dev` runs the same command and exits 0 without connecting. That skip is deliberate until the workflow can assume the simulator role. Do not read a green deploy as a passed smoke.

---

## S-08 Sweeper

Adds the Sweeper to the existing stack `Kohra-<stage>-Hazard`. There is no new stack. The function is `kohra-sweeper-<stage>`. The schedule has the same name and runs once a minute. Messaging, the consumer, the tables, the bus and `kohra-hazard-dlq-<stage>` stay as they are. No new value is pasted into `stages/*.json`.

A car that stops messaging leaves the retained tile after its own timer: about 90 seconds for a hard brake, 10 minutes for a stop, 30 minutes for a crash. The id stays in the cleared list for a minute. The database row stays for a day, so the same report cannot reopen.

### 0. Sign in

The session that failed the first S-07 deploy had expired. Sign in again before this deploy.

```sh
aws sso login --profile kohra
aws sts get-caller-identity --profile kohra --region ap-south-1
export AWS_PROFILE=kohra
export CDK_DEFAULT_ACCOUNT=$(aws sts get-caller-identity --profile kohra --region ap-south-1 --query Account --output text)
export PATH=/usr/local/bin:$PATH
```

The identity command should print `"Account"` and an `Arn` containing `AWSReservedSSO_AdministratorAccess`. Do not paste that JSON into chat.

### 1. Deploy `Hazard` on dev

From the repo root, on the `s-08-sweeper` branch, before you merge. Merging runs `deploy-dev`, which updates this stack and skips the real IoT check.

```sh
pnpm --filter @kohra/infra exec cdk deploy Hazard -c stage=dev --profile kohra
```

The `addDependency` warning is the one this CDK version already prints. Leave it. It does not change the deploy.

Stop at the IAM prompt. Answer `y` only when the change is the new Sweeper function role and the new schedule role.

The Sweeper function role may:

- read and write `kohra-hazards-dev` and `kohra-devices-dev`, including the `byExpiry` index. The actions are `BatchGetItem`, `BatchWriteItem`, `ConditionCheckItem`, `DeleteItem`, `DescribeTable`, `GetItem`, `GetRecords`, `GetShardIterator`, `PutItem`, `Query`, `Scan` and `UpdateItem`. `GetRecords` and `GetShardIterator` are on those tables, the same grant the consumer already has. This role has no Kinesis permission.
- `events:PutEvents` on `kohra-bus-dev`
- `iot:Publish` on `kohra/v1/dev/state/*` and `kohra/v1/dev/ops/clusters`
- `iot:RetainPublish` on `kohra/v1/dev/state/*` only
- the AWS managed policy `AWSLambdaBasicExecutionRole`, which lets the function write its own log group

The schedule role may `lambda:InvokeFunction` on `kohra-sweeper-dev` and on that function's versions. The schedule shows retry attempts 0, and a maximum event age of 86400 seconds (the CDK default). With zero retries a failed minute is left for the next minute, which still queries the previous bucket.

Answer `n` if the driver role changes, if anyone can publish `hz`, if a new user or access key appears, if Messaging's rule roles change, or if the consumer role changes. The consumer stays at the account default concurrency and a 30 second timeout. The Sweeper has no reserved concurrency either: this account's Lambda quota is 10, and AWS keeps 10 executions unreserved, so a reservation of 1 was rejected on the first S-08 deploy. That attempt rolled back. The IAM table on the next deploy is the same one above.

Expected outputs, unchanged:

```
HazardsTable = kohra-hazards-dev
DevicesTable = kohra-devices-dev
BusName = kohra-bus-dev
```

### 2. Hard-brake check on a laptop

Run this after the deploy finishes. It uses a Cognito driver, the same way `tools/smoke` does. It does not use the `kohra` admin profile and it does not use the deploy role. Do not run `tools/smoke` for this check. The 3-second STOPPED smoke already passed. The 10-minute stop is a unit test, not this check.

The command publishes one simulated HARD_BRAKE on tile `tdbmz` (Arabian Sea). The road position is about a million metres from the TD 5 sample at 1534.2, so it does not merge with the old smoke stops (the merge distance is 150 m). Other stops on that tile may still be there. Do not delete those rows.

The command keeps looking until that cluster id is in `cleared`. The first wait can be up to about two minutes: the hard-brake timer, the 15 second loop gap, and one minute in case the run had just finished its fourth pass. If it misses, run the command once more. A second miss is the failure.

```sh
export PATH=/usr/local/bin:$PATH
pnpm --filter @kohra/sweeper run live-check -- --stage dev
```

Expected: exit 0, and a line `HARD_BRAKE <id> listed in cleared on kohra/v1/dev/state/tdbmz`.

---

## S-11 Observability

Creates the stack `Kohra-<stage>-Observability` (construct id `Observability`): dashboard `KOHRA-<stage>`, topic `kohra-alarms-<stage>`, the latency, error, iterator-age, dead-letter and rule-throttle alarms, and on dev only the monthly budget `kohra-monthly-dev`. No Lambda. No new value is pasted into `stages/*.json`. Identity, Messaging and Hazard are not part of this deploy.

The latency graph stays empty until a follower sends a real fast-path acknowledgement. An empty graph is still the right dashboard. Do not publish a sample to make it move. The incidents panel and the API 5xx alarm are not on this dashboard. Those services are not built.

Cost sits in the TD 19.2 CloudWatch line: one dashboard and the metrics the Hazard Service and Sweeper already emit, plus these alarms. This runbook does not add a separate price. Do not destroy the stack to check it.

### 0. Sign in and deploy `Observability` on dev

From the repo root, on the `s-11-observability` branch, before you merge. SSO expires, so sign in even if a recent command worked.

```sh
aws sso login --profile kohra
aws sts get-caller-identity --profile kohra --region ap-south-1
export AWS_PROFILE=kohra
export CDK_DEFAULT_ACCOUNT=$(aws sts get-caller-identity --profile kohra --region ap-south-1 --query Account --output text)
export PATH=/usr/local/bin:$PATH
pnpm --filter @kohra/infra exec cdk deploy Observability -c stage=dev --profile kohra
```

The identity command should print `"Account"` and an `Arn` containing `AWSReservedSSO_AdministratorAccess`. Do not paste that JSON into chat.

The deploy stops at `Do you wish to deploy these changes (y/n)?`. Read the IAM table before you type.

The only permission this deploy adds is on the new topic `kohra-alarms-dev`: `cloudwatch.amazonaws.com` may `sns:Publish`, and only when the message is from the alarms in this stack. Expect the table to be empty, or to contain only that topic policy.

Answer `n` if Identity, Messaging, or Hazard is in the stacks being updated, if the driver role changes, if anyone can publish `hz`, if a new user or access key appears, if Messaging's rule roles change, or if the Hazard consumer or Sweeper role changes.

The warning `aws-cdk-lib.Stack#addDependency is deprecated` is already printed by this CDK version. Leave it. It does not change the deploy.

Expected: the command finishes with `Observability` (`Kohra-dev-Observability`) deployed, and it does not update Identity, Messaging, or Hazard.

### 1. Confirm the inbox

AWS emails `shreyasbs2006@gmail.com` and `kapoormuhir@gmail.com`. Each message is a subscription confirmation for `kohra-alarms-dev`. The subscription stays `PendingConfirmation` until that person clicks the link. Until the click, no alarm mail arrives for that inbox. A pending subscription is not success.

Click the link in `shreyasbs2006@gmail.com` before the test below. Ask Muhir to click the one in `kapoormuhir@gmail.com`, or that inbox stays silent. The page should say the subscription is confirmed.

AWS Budgets sends its own confirmation to the same two addresses. Click that too, or the US$10 and US$25 lines will not arrive. That mail is separate from the alarm topic.

### 2. Test the dead-letter alarm, then put it back

Do this only after your own confirmation click. This sets `kohra-dlq-dev` to ALARM, which sends the mail, and then sets it back to OK. Do not leave it in ALARM.

```sh
aws cloudwatch set-alarm-state --alarm-name kohra-dlq-dev --state-value ALARM --state-reason "S-11 test" --profile kohra --region ap-south-1
```

Wait for the mail. It comes from AWS Notifications and names `kohra-dlq-dev`. If it does not arrive within a few minutes, the subscription is still pending. Set the alarm back to OK anyway, then stop and say the mail did not arrive.

When the mail has arrived:

```sh
aws cloudwatch set-alarm-state --alarm-name kohra-dlq-dev --state-value OK --state-reason "S-11 test done" --profile kohra --region ap-south-1
```

### 3. Dashboard and budget

```sh
aws cloudwatch list-dashboards --profile kohra --region ap-south-1 --query 'DashboardEntries[].DashboardName' --output text
```

Expected: the names include `KOHRA-dev`. The widgets can be empty. p50 and p95 appear on the latency graph only after a real fast-path acknowledgement. Do not treat an empty latency graph as a passed check.

Budgets answers from `us-east-1`. The command uses the account variable already in this shell. Do not paste the account id.

```sh
aws budgets describe-budgets --account-id "$CDK_DEFAULT_ACCOUNT" --profile kohra --region us-east-1 --query 'Budgets[].BudgetName' --output text
```

Expected: the names include `kohra-monthly-dev`. After you can see that name, delete the hand-made Day-1 budget and keep the stack's. If you cannot tell which name is the hand-made one, paste the budget names and stop. Do not paste the account id. Do not delete `kohra-monthly-dev`.

```sh
aws budgets delete-budget --account-id "$CDK_DEFAULT_ACCOUNT" --budget-name "PASTE-THE-HAND-MADE-NAME" --profile kohra --region us-east-1
```

Replace `PASTE-THE-HAND-MADE-NAME` with the other budget's name. If `kohra-monthly-dev` is the only name, there is nothing to delete.

### What to paste back

- The alarm mail arrived, and `kohra-dlq-dev` is back to OK.
- The dashboard name `KOHRA-dev` and the budget name `kohra-monthly-dev`.
- Not the account id, and not a WebSocket URL.
