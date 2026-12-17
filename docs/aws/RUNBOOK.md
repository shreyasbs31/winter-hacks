# KOHRA AWS runbook

Every AWS step for KOHRA, in the order Shreyas runs them. The agent writes these steps and never runs them. All commands use profile `kohra` and region `ap-south-1`; run them from the repo root on Node 22 unless a step says otherwise. CDK commands use the repo's own CDK (`pnpm --filter @kohra/infra exec cdk ...`), so a global `aws-cdk` is not needed.

Placeholders: `<ACCOUNT_ID>` is the 12-digit account ID. Never commit it; `stages/*.json` holds public IDs only.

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

CDK shows the IAM changes (an OIDC provider for `token.actions.githubusercontent.com` and the role `kohra-github-deploy`) and asks `Do you wish to deploy these changes (y/n)?`. Check that the role's condition says `repo:shreyasbs31/winter-hacks:ref:refs/heads/main`, then answer `y`.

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
