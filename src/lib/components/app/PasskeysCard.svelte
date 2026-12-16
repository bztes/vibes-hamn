<script lang="ts">
	import { onMount } from 'svelte';
	import { PasskeyManager } from '@bztes/vibes-pwdless/client';
	import { CircleCheck, Fingerprint, Pencil, Plus, Trash } from '@lucide/svelte';
	import {
		deletePasskey,
		finishPasskeyRegistration,
		getPasskeys,
		renamePasskey,
		startPasskeyRegistration
	} from '#lib/remote/auth.remote.js';
	import Alert from '#lib/components/ui/Alert.svelte';
	import Badge from '#lib/components/ui/Badge.svelte';
	import Button from '#lib/components/ui/Button.svelte';
	import Card from '#lib/components/ui/Card.svelte';
	import Dialog from '#lib/components/ui/Dialog.svelte';
	import Field from '#lib/components/ui/Field.svelte';
	import Input from '#lib/components/ui/Input.svelte';
	import ConfirmIdentity from './ConfirmIdentity.svelte';

	const passkeys = $derived(await getPasskeys());

	/** adding or removing needs a recent sign-in: `confirm` is `ask` while confirming it's you */
	const manager = new PasskeyManager({
		startPasskeyRegistration,
		finishPasskeyRegistration,
		renamePasskey,
		deletePasskey
	});

	/** `supported` is false until mounted: no "not supported" flash */
	let mounted = $state(false);
	onMount(() => {
		mounted = true;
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

	const titles = { add: 'Add a passkey', rename: 'Rename passkey', remove: 'Remove passkey' };

	function open(next: NonNullable<typeof dialog>) {
		dialog = next;
		manager.reset();
		name =
			next.kind === 'add' ? manager.defaultName() : next.kind === 'rename' ? next.passkey.name : '';
	}

	async function submit(e: SubmitEvent) {
		e.preventDefault();
		if (!dialog) return;
		const ok =
			dialog.kind === 'add'
				? await manager.add(name)
				: dialog.kind === 'rename'
					? await manager.rename(dialog.passkey.id, name)
					: await manager.remove(dialog.passkey.id);
		if (ok) dialog = null;
	}

	const date = (d: Date) => d.toLocaleDateString(undefined, { dateStyle: 'medium' });
</script>

<Card
	title="Passkeys"
	description="Sign in with your fingerprint, face or device PIN instead of an email link."
	flush
>
	{#snippet actions()}
		{#if manager.supported}
			<Button size="sm" onclick={() => open({ kind: 'add' })}><Plus /> Add passkey</Button>
		{/if}
	{/snippet}
	{#if mounted && !manager.supported}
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
	title={manager.confirm === 'ask' ? "Confirm it's you" : dialog ? titles[dialog.kind] : ''}
	description={manager.confirm === 'ask'
		? undefined
		: dialog?.kind === 'add'
			? 'Your browser or password manager asks where to save it.'
			: dialog?.kind === 'remove'
				? dialog.passkey.name
				: undefined}
	size="sm"
>
	{#if manager.confirm === 'ask'}
		<ConfirmIdentity onconfirmed={manager.confirmed} />
	{:else if dialog}
		<form id="passkey-form" class="grid gap-4" onsubmit={submit}>
			{#if manager.confirm === 'done'}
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
			{#if manager.error}<Alert tone="danger" size="sm">{manager.error}</Alert>{/if}
		</form>
	{/if}
	{#snippet footer()}
		<Button variant="ghost" onclick={() => (dialog = null)}>Cancel</Button>
		{#if manager.confirm !== 'ask'}
			<Button
				type="submit"
				form="passkey-form"
				variant={dialog?.kind === 'remove' ? 'danger' : 'primary'}
				loading={manager.pending}
			>
				{dialog?.kind === 'add' ? 'Add passkey' : dialog?.kind === 'rename' ? 'Save' : 'Remove'}
			</Button>
		{/if}
	{/snippet}
</Dialog>
