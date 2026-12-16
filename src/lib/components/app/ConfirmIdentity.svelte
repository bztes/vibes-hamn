<script lang="ts">
	import { ConfirmIdentity } from '@bztes/vibes-pwdless/client';
	import { Fingerprint, Mail, ShieldCheck } from '@lucide/svelte';
	import {
		confirmWithCode,
		finishPasskeyConfirm,
		getPasskeys,
		sendConfirmCode,
		startPasskeyConfirm
	} from '#lib/remote/auth.remote.js';
	import Alert from '#lib/components/ui/Alert.svelte';
	import Button from '#lib/components/ui/Button.svelte';
	import Field from '#lib/components/ui/Field.svelte';
	import Input from '#lib/components/ui/Input.svelte';

	/**
	 * "Confirm it's you" before a security change: with one of your passkeys or
	 * a code sent by email. Stays on the page; the session counts as confirmed
	 * for 10 minutes afterwards.
	 */
	interface Props {
		onconfirmed: () => void;
	}

	let { onconfirmed }: Props = $props();

	/** offer "Use a passkey" (the user has one) */
	const passkey = $derived((await getPasskeys()).length > 0);

	const confirm = new ConfirmIdentity(
		{ startPasskeyConfirm, finishPasskeyConfirm, sendConfirmCode, confirmWithCode },
		{ onconfirmed: () => onconfirmed() }
	);
</script>

<div class="grid gap-4">
	<p class="text-sm text-zinc-500">
		For your safety, confirm it's you first. You won't be asked again for 10 minutes.
	</p>

	{#if confirm.sentOn}
		<form class="grid gap-3" onsubmit={confirm.submitCode}>
			<Field
				label="Code"
				hint={confirm.sentOn === 'email'
					? 'We emailed you a 6-digit code.'
					: "No email could be sent, so the code is in Hamn's server log."}
			>
				<Input
					bind:value={confirm.code}
					autocomplete="one-time-code"
					inputmode="numeric"
					placeholder="123456"
					maxlength={7}
					class="font-mono tracking-widest"
					required
					autofocus
				/>
			</Field>
			<div class="flex flex-wrap justify-between gap-2">
				<Button
					variant="ghost"
					size="sm"
					loading={confirm.pending === 'send'}
					onclick={confirm.sendCode}
				>
					Send a new code
				</Button>
				<Button type="submit" variant="primary" size="sm" loading={confirm.pending === 'code'}>
					<ShieldCheck /> Confirm
				</Button>
			</div>
		</form>
	{:else}
		<div class="grid gap-2">
			{#if passkey}
				<Button
					variant="primary"
					loading={confirm.pending === 'passkey'}
					onclick={confirm.withPasskey}
				>
					<Fingerprint /> Use a passkey
				</Button>
			{/if}
			<Button loading={confirm.pending === 'send'} onclick={confirm.sendCode}>
				<Mail /> Email me a code
			</Button>
		</div>
	{/if}

	{#if confirm.error}<Alert tone="danger" size="sm">{confirm.error}</Alert>{/if}
</div>
