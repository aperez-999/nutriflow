import { useState } from 'react';
import { Button, FormControl, FormLabel, HStack, Input, Stack, Text } from '@chakra-ui/react';
import PasswordInput from '../Auth/PasswordInput';
import { disableTwoFactor, enableTwoFactor, startTwoFactor } from '../../services/api';

/**
 * Two-step sign-in: after the password, a code by email. It goes on only once a code has
 * reached the inbox, and off only with the password.
 */
function TwoStep({ account, toast, onSaved }) {
  const [codeSent, setCodeSent] = useState(false);
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [isWorking, setIsWorking] = useState(false);

  const fail = (error, fallback) =>
    toast({ title: error?.message || fallback, status: 'error', duration: 4000, isClosable: true });

  const run = async (work) => {
    setIsWorking(true);
    try {
      await work();
    } finally {
      setIsWorking(false);
    }
  };

  if (account.twoFactor) {
    return (
      <Stack spacing={4} as="form" onSubmit={(e) => {
        e.preventDefault();
        run(async () => {
          try {
            const { user } = await disableTwoFactor(password);
            onSaved(user);
            setPassword('');
            toast({ title: 'Two-step sign-in is off', status: 'success', duration: 3000, isClosable: true });
          } catch (error) {
            fail(error, 'Unable to turn it off right now');
          }
        });
      }}>
        <Text fontSize="sm">On. Signing in with your password also needs a code from your email.</Text>
        <FormControl isRequired>
          <FormLabel>Password</FormLabel>
          <PasswordInput autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </FormControl>
        <HStack><Button type="submit" variant="outline" isLoading={isWorking}>Turn off</Button></HStack>
      </Stack>
    );
  }

  if (!account.emailVerified) {
    return <Text fontSize="sm" color="fg.muted">Confirm your email first, so the codes reach you.</Text>;
  }

  return (
    <Stack spacing={4} as="form" onSubmit={(e) => {
      e.preventDefault();
      run(async () => {
        try {
          if (!codeSent) {
            await startTwoFactor();
            setCodeSent(true);
            return;
          }
          const { user } = await enableTwoFactor(code);
          onSaved(user);
          setCodeSent(false);
          setCode('');
          toast({ title: 'Two-step sign-in is on', status: 'success', duration: 3000, isClosable: true });
        } catch (error) {
          fail(error, 'Unable to send a code right now');
        }
      });
    }}>
      <Text fontSize="sm" color="fg.muted">
        {codeSent ? `We sent a code to ${account.email}.` : 'Off. Turn it on and someone with only your password can’t get in.'}
      </Text>
      {codeSent && (
        <FormControl isRequired>
          <FormLabel>Code</FormLabel>
          <Input
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            letterSpacing="0.4em"
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
            autoFocus
          />
        </FormControl>
      )}
      <HStack>
        <Button type="submit" variant="outline" isLoading={isWorking} isDisabled={codeSent && code.length !== 6}>
          {codeSent ? 'Turn on' : 'Send a code'}
        </Button>
      </HStack>
    </Stack>
  );
}

export default TwoStep;
