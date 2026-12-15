<script lang="ts">
	import { Save } from '@lucide/svelte';
	import { changeEmail, getMe } from '#lib/remote/auth.remote.js';
	import Button from '#lib/components/ui/Button.svelte';
	import PageHeader from '#lib/components/ui/PageHeader.svelte';
	import Card from '#lib/components/ui/Card.svelte';
	import Field from '#lib/components/ui/Field.svelte';
	import Input from '#lib/components/ui/Input.svelte';
	import { toast } from '#lib/components/ui/toast.svelte.js';
	import PasskeysCard from '#lib/components/app/PasskeysCard.svelte';
	import ConfirmIdentity from '#lib/components/app/ConfirmIdentity.svelte';
	import Dialog from '#lib/components/ui/Dialog.svelte';

	const me = $derived(await getMe());

	let emailForm = $state<HTMLFormElement>();
	/** changing the email needs a recent sign-in, like adding a passkey */
	let confirming = $state(false);
</script>

<svelte:head><title>Account · Hamn</title></svelte:head>

<PageHeader title="Account">
	{#snippet description()}
		Signed in as <span class="font-medium text-zinc-900 dark:text-zinc-100">{me?.username}</span>
		({me?.role})
	{/snippet}
</PageHeader>

<div class="mt-8 flex max-w-5xl flex-wrap items-start gap-6 *:flex-1 *:basis-md">
	<Card title="Email" description="Where your sign-in links go.">
		<form
			bind:this={emailForm}
			{...changeEmail.enhance(async ({ submit }) => {
				if (!(await submit())) return;
				if (changeEmail.result?.confirm) confirming = true;
				else toast.success('Email saved');
			})}
			class="grid gap-4"
		>
			<Field issues={changeEmail.fields.email.issues()}>
				<Input
					{...changeEmail.fields.email.as('email', me?.email ?? '')}
					autocomplete="email"
					required
				/>
			</Field>
			<div class="flex justify-end">
				<Button type="submit" variant="primary" loading={!!changeEmail.pending}
					><Save /> Save</Button
				>
			</div>
		</form>
	</Card>
	<PasskeysCard />
</div>

<Dialog bind:open={confirming} title="Confirm it's you" size="sm">
	<ConfirmIdentity
		onconfirmed={() => {
			confirming = false;
			emailForm?.requestSubmit();
		}}
	/>
</Dialog>
