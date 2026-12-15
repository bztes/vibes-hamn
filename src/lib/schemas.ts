import * as v from 'valibot';

export const username = v.pipe(
	v.string(),
	v.trim(),
	v.toLowerCase(),
	v.minLength(3, 'At least 3 characters'),
	v.maxLength(32, 'At most 32 characters'),
	v.regex(/^[a-z0-9._-]+$/, 'Only letters, numbers, . _ and -')
);

export const email = v.pipe(
	v.string(),
	v.trim(),
	v.toLowerCase(),
	v.rfcEmail('Not a valid email address'),
	v.maxLength(254, 'Too long')
);
