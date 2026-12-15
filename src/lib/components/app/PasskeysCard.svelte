<script lang="ts">
	import { onMount } from 'svelte';
	import { browserSupportsWebAuthn, sendSignal, startRegistration } from '@simplewebauthn/browser';
	import { CircleCheck, Fingerprint, Pencil, Plus, Trash } from '@lucide/svelte';
	import {
		deletePasskey,
		finishPasskeyRegistration,
		getPasskeys,
		renameUserPasskey,
		startPasskeyRegistration
	} from '#lib/remote/passkey.remote.js';
	import { guessDeviceName, passkeyError } from '#lib/passkey.js';
	import Alert from '#lib/components/ui/Alert.svelte';
	import Badge from '#lib/components/ui/Badge.svelte';
	import Button from '#lib/components/ui/Button.svelte';
	import Card from '#lib/components/ui/Card.svelte';
	import Dialog from '#lib/components/ui/Dialog.svelte';
	import Field from '#lib/components/ui/Field.svelte';
	import Input from '#lib/components/ui/Input.svelte';
	import ConfirmIdentity from './ConfirmIdentity.svelte';

	const passkeys = $derived(await getPasskeys());

	let supported = $state(true);
	onMount(() => {
		supported = browserSupportsWebAuthn();
	});

	type Passkey = (typeof passkeys)[number];

	// one dialog at a time: adding, renaming or removing
	let dialog = $state<
		| { kind: 'add' }
		| { kind: 'rename'; passkey: Passkey }
		| { kind: 'remove'; passkey: Passkey }
		| null
	>(null);
	let name = $state('');
	let busy = $state(false);
	let dialogError = $state('');
	/** adding or removing needs a recent sign-in: `ask` while confirming it's you, `done` right after */
	let confirm = $state<'ask' | 'done' | null>(null);

	const titles = { add: 'Add a passkey', rename: 'Rename passkey', remove: 'Remove passkey' };

	function open(next: NonNullable<typeof dialog>) {
		dialog = next;
		dialogError = '';
		confirm = null;
		name =
			next.kind === 'add' ? guessDeviceName() : next.kind === 'rename' ? next.passkey.name : '';
	}

	async function run(action: () => Promise<void>) {
		busy = true;
		dialogError = '';
		try {
			await action();
			dialog = null;
		} catch (e) {
			const message = passkeyError(e);
			if (message === 'confirm-required') confirm = 'ask';
			else if (message) dialogError = message;
		} finally {
			busy = false;
		}
	}

	const add = () =>
		run(async () => {
			const optionsJSON = await startPasskeyRegistration();
			const response = await startRegistration({ optionsJSON });
			await finishPasskeyRegistration({ name, response });
		});

	const rename = (passkey: Passkey) => run(() => renameUserPasskey({ id: passkey.id, name }));

	const remove = (passkey: Passkey) =>
		run(async () => {
			const info = await deletePasskey(passkey.id);
			// let the password manager drop it too (where browsers support it)
			await sendSignal({
				signalName: 'allAcceptedCredentials',
				rpID: info.rpID,
				userID: info.userID,
				allAcceptedCredentialIDs: info.allAcceptedCredentialIds
			}).catch(() => {});
		});

	function submit(e: SubmitEvent) {
		e.preventDefault();
		if (!dialog) return;
		if (dialog.kind === 'add') void add();
		else if (dialog.kind === 'rename') void rename(dialog.passkey);
		else void remove(dialog.passkey);
	}

	const date = (d: Date) => d.toLocaleDateString(undefined, { dateStyle: 'medium' });
</script>

<Card
	title="Passkeys"
	description="Sign in with your fingerprint, face or device PIN instead of an email link."
	flush
>
	{#snippet actions()}
		{#if supported}
			<Button size="sm" onclick={() => open({ kind: 'add' })}><Plus /> Add passkey</Button>
		{/if}
	{/snippet}
	{#if !supported}
		<div class="border-b border-zinc-200 px-5 py-3 dark:border-zinc-800/80">
			<Alert size="sm">This browser does not support passkeys.</Alert>
		</div>
	{/if}
	<ul class="divide-y divide-zinc-100 dark:divide-zinc-800/60">
		{#each passkeys as passkey (passkey.id)}
			<li class="flex items-center gap-3 px-5 py-3">
				<Fingerprint class="size-4 shrink-0 text-zinc-500" />
				<div class="min-w-0 flex-1">
					<p class="truncate text-sm font-medium">{passkey.name}</p>
					<p class="truncate text-xs text-zinc-500">
						Added {date(passkey.createdAt)} ·
						{passkey.lastUsedAt ? `last used ${date(passkey.lastUsedAt)}` : 'not used yet'}
					</p>
				</div>
				{#if passkey.backedUp}<Badge>synced</Badge>{/if}
				<Button
					variant="ghost"
					size="icon-sm"
					aria-label="Rename {passkey.name}"
					title="Rename"
					onclick={() => open({ kind: 'rename', passkey })}
				>
					<Pencil />
				</Button>
				<Button
					variant="danger-ghost"
					size="icon-sm"
					aria-label="Remove {passkey.name}"
					title="Remove"
					onclick={() => open({ kind: 'remove', passkey })}
				>
					<Trash />
				</Button>
			</li>
		{:else}
			<li class="px-5 py-6 text-center text-sm text-zinc-500">No passkeys yet.</li>
		{/each}
	</ul>
</Card>

<Dialog
	bind:open={() => !!dialog, (o) => !o && (dialog = null)}
	title={confirm === 'ask' ? "Confirm it's you" : dialog ? titles[dialog.kind] : ''}
	description={confirm === 'ask'
		? undefined
		: dialog?.kind === 'add'
			? 'Your browser or password manager asks where to save it.'
			: dialog?.kind === 'remove'
				? dialog.passkey.name
				: undefined}
	size="sm"
>
	{#if confirm === 'ask'}
		<ConfirmIdentity onconfirmed={() => (confirm = 'done')} />
	{:else if dialog}
		<form id="passkey-form" class="grid gap-4" onsubmit={submit}>
			{#if confirm === 'done'}
				<p class="flex items-center gap-2 text-sm text-emerald-600 dark:text-emerald-400">
					<CircleCheck class="size-4" /> Confirmed. Now {dialog.kind === 'remove'
						? 'remove'
						: 'add'} the passkey.
				</p>
			{/if}
			{#if dialog.kind === 'remove'}
				<p class="text-sm text-zinc-500">
					You can no longer sign in with this passkey. Sign-in links still work.
				</p>
			{:else}
				<Field label="Name" hint="To tell your passkeys apart.">
					<Input bind:value={name} maxlength={60} required />
				</Field>
			{/if}
			{#if dialogError}<Alert tone="danger" size="sm">{dialogError}</Alert>{/if}
		</form>
	{/if}
	{#snippet footer()}
		<Button variant="ghost" onclick={() => (dialog = null)}>Cancel</Button>
		{#if confirm !== 'ask'}
			<Button
				type="submit"
				form="passkey-form"
				variant={dialog?.kind === 'remove' ? 'danger' : 'primary'}
				loading={busy}
			>
				{dialog?.kind === 'add' ? 'Add passkey' : dialog?.kind === 'rename' ? 'Save' : 'Remove'}
			</Button>
		{/if}
	{/snippet}
</Dialog>
