import {createHash} from 'node:crypto'

import {
  BskyAgent,
  createOp,
  createUpdateOp,
  Secp256k1Keypair,
  type TestNetwork,
} from '../../dev-env/showcase-deps.ts'

/** Register a repeatable fixture DID with fresh keys in this reset's private PLC. */
export async function createFixtureAccount(network: TestNetwork, handle: string, password: string) {
  const {pds} = network
  const {accountManager, actorStore, cfg, plcClient, plcRotationKey, sequencer} = pds.ctx
  const normalizedHandle = await accountManager.normalizeAndValidateHandle(handle)
  const email = `${handle.split('.')[0]}@example.invalid`
  const agent = new BskyAgent({service: pds.url})

  /*
   * The DID hashes the signed genesis operation. Use a public bootstrap key
   * and a fixed endpoint for that op. Replace the sole bootstrap rotation key
   * and signing key before creating the account or sequencing any repo events.
   */
  const bootstrapKey = await Secp256k1Keypair.import(
    createHash('sha256').update('KeepSnappy Showcase PLC genesis v1').digest(),
  )
  const genesis = await createOp({
    handle: normalizedHandle,
    pds: 'https://showcase.invalid',
    signingKey: bootstrapKey.did(),
    rotationKeys: [bootstrapKey.did()],
    signer: bootstrapKey,
  })
  const did = genesis.did as `did:plc:${string}`
  const signingKey = await Secp256k1Keypair.create({exportable: true})
  const active = await createUpdateOp(genesis.op, bootstrapKey, op => ({
    ...op,
    rotationKeys: [plcRotationKey.did()],
    verificationMethods: {atproto: signingKey.did()},
    services: {atproto_pds: {type: 'AtprotoPersonalDataServer', endpoint: cfg.service.publicUrl}},
  }))
  await plcClient.sendOperation(did, genesis.op)
  await plcClient.sendOperation(did, active)

  // Match the pinned PDS create-account flow after deriving the fixture DID.
  await actorStore.create(did, signingKey)
  const commit = await actorStore.transact(did, txn => txn.repo.createRepo([]))
  const session = await accountManager.createAccountAndSession({
    did,
    handle: normalizedHandle,
    email,
    password,
    repoCid: commit.cid,
    repoRev: commit.rev,
  })
  await sequencer.sequenceAccountCreation(did, normalizedHandle, commit)
  agent.sessionManager.session = {...session, did, handle: normalizedHandle, email, active: true}
  return {agent, did}
}
