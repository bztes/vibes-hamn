<script lang="ts">
	import { KeyRound } from '@lucide/svelte';
	import { changePassword, getMe } from '#lib/remote/auth.remote.js';
	import Button from '#lib/components/ui/Button.svelte';
	import PageHeader from '#lib/components/ui/PageHeader.svelte';
	import Card from '#lib/components/ui/Card.svelte';
	import Field from '#lib/components/ui/Field.svelte';
	import Input from '#lib/components/ui/Input.svelte';
	import { toast } from '#lib/components/ui/toast.svelte.js';
	import TwoFactorCard from '#lib/components/app/TwoFactorCard.svelte';

	const me = $derived(await getMe());
</script>

<svelte:head><title>Account · Hamn</title></svelte:head>

<PageHeader title="Account">
	{#snippet description()}
		Signed in as <span class="font-medium text-zinc-900 dark:text-zinc-100">{me?.username}</span>
		({me?.role})
	{/snippet}
</PageHeader>

<div class="mt-8 flex max-w-5xl flex-wrap items-start gap-6 *:flex-1 *:basis-md">
	<Card title="Change password">
		<form
			{...changePassword.enhance(async ({ element, submit }) => {
				if (await submit()) {
					element.reset();
					toast.success('Password changed');
				}
			})}
			class="grid gap-4"
		>
			<Field label="Current password" issues={changePassword.fields._current.issues()}>
				<Input {...changePassword.fields._current.as('password')} autocomplete="current-password" />
			</Field>
			<Field label="New password" issues={changePassword.fields._new.issues()}>
				<Input {...changePassword.fields._new.as('password')} autocomplete="new-password" />
			</Field>
			<Field label="Confirm new password" issues={changePassword.fields._confirm.issues()}>
				<Input {...changePassword.fields._confirm.as('password')} autocomplete="new-password" />
			</Field>
			<div class="flex justify-end">
				<Button type="submit" variant="primary" loading={!!changePassword.pending}
					><KeyRound /> Change password</Button
				>
			</div>
		</form>
	</Card>
	<TwoFactorCard />
</div>
