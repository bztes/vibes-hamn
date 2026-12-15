<script lang="ts">
	import { startAuthentication } from '@simplewebauthn/browser';
	import { Fingerprint, Mail, ShieldCheck } from '@lucide/svelte';
	import { confirmWithCode, sendConfirmCode } from '#lib/remote/auth.remote.js';
	import {
		finishPasskeyConfirm,
		getPasskeys,
		startPasskeyConfirm
	} from '#lib/remote/passkey.remote.js';
	import { passkeyError } from '#lib/passkey.js';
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

	let busy = $state<'passkey' | 'send' | 'code' | null>(null);
	let message = $state('');
	let sentVia = $state<'email' | 'log' | null>(null);
	let code = $state('');

	async function run(kind: NonNullable<typeof busy>, action: () => Promise<void>) {
		busy = kind;
		message = '';
		try {
			await action();
		} catch (e) {
			message = passkeyError(e) ?? '';
		} finally {
			busy = null;
		}
	}

	const withPasskey = () =>
		run('passkey', async () => {
			const optionsJSON = await startPasskeyConfirm();
			const response = await startAuthentication({ optionsJSON });
			await finishPasskeyConfirm(response);
			onconfirmed();
		});

	const sendCode = () =>
		run('send', async () => {
			sentVia = (await sendConfirmCode()).via;
			code = '';
		});

	const checkCode = (e: SubmitEvent) => {
		e.preventDefault();
		void run('code', async () => {
			await confirmWithCode(code);
			onconfirmed();
		});
	};
</script>

<div class="grid gap-4">
	<p class="text-sm text-zinc-500">
		For your safety, confirm it's you first. You won't be asked again for 10 minutes.
	</p>

	{#if sentVia}
		<form class="grid gap-3" onsubmit={checkCode}>
			<Field
				label="Code"
				hint={sentVia === 'email'
					? 'We emailed you a 6-digit code.'
					: "No email could be sent, so the code is in Hamn's server log."}
			>
				<Input
					bind:value={code}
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
				<Button variant="ghost" size="sm" loading={busy === 'send'} onclick={sendCode}>
					Send a new code
				</Button>
				<Button type="submit" variant="primary" size="sm" loading={busy === 'code'}>
					<ShieldCheck /> Confirm
				</Button>
			</div>
		</form>
	{:else}
		<div class="grid gap-2">
			{#if passkey}
				<Button variant="primary" loading={busy === 'passkey'} onclick={withPasskey}>
					<Fingerprint /> Use a passkey
				</Button>
			{/if}
			<Button loading={busy === 'send'} onclick={sendCode}>
				<Mail /> Email me a code
			</Button>
		</div>
	{/if}

	{#if message}<Alert tone="danger" size="sm">{message}</Alert>{/if}
</div>
