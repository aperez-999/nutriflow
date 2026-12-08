import { useContext, useState } from 'react';
import {
  Alert,
  AlertDescription,
  Button,
  Flex,
  FormControl,
  FormLabel,
  Input,
  Link,
  Text,
  VStack,
} from '@chakra-ui/react';
import { Link as RouterLink, useLocation, useNavigate } from 'react-router-dom';
import { AuthContext } from '../../context/AuthContext';
import { login as loginApi, resendLoginCode, verifyLoginCode } from '../../services/api';
import AuthLayout from './AuthLayout';
import { LoginPanel } from './AuthPanels';
import GoogleButton from './GoogleButton';
import PasswordInput from './PasswordInput';
import { forgetRememberedUser, readRememberedUser, safeReturnPath } from './rememberedUser';

// Names for "Log in to continue to …" when a signed-out visitor followed a link into the app.
const DESTINATIONS = { '/dashboard': 'Today', '/fitness-hub': 'Coach', '/library': 'your Library', '/profile': 'your profile', '/settings': 'Settings' };

function Login() {
  const location = useLocation();
  // Where to go after login: a protected link (router state) or an expired session (query).
  const query = new URLSearchParams(location.search);
  const from = safeReturnPath(location.state?.from || query.get('from'));
  const expired = query.get('expired') === '1';
  const [remembered, setRemembered] = useState(readRememberedUser);
  // An email handed over from sign-up ("already has an account") wins over the remembered one.
  const [credentials, setCredentials] = useState(() => ({ email: location.state?.email || remembered?.email || '', password: '' }));
  const [formError, setFormError] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  // Set when the password was right and an emailed code is the second step.
  const [challenge, setChallenge] = useState(null);
  const [code, setCode] = useState('');
  const [notice, setNotice] = useState('');
  const navigate = useNavigate();
  const { login } = useContext(AuthContext);

  const handleChange = (e) => setCredentials((prev) => ({ ...prev, [e.target.name]: e.target.value }));

  const handleSubmit = async (e) => {
    e.preventDefault();
    setFormError('');
    setIsLoading(true);
    try {
      const response = await loginApi(credentials);
      if (response?.twoFactor) {
        setChallenge(response);
        return;
      }
      login(response);
      navigate(from || '/dashboard', { replace: true });
    } catch (error) {
      setFormError(error?.message || error.response?.data?.message || 'That email and password don’t match. Try again.');
    } finally {
      setIsLoading(false);
    }
  };

  const submitCode = async (e) => {
    e.preventDefault();
    setFormError('');
    setIsLoading(true);
    try {
      const response = await verifyLoginCode({ challenge: challenge.challenge, code });
      login(response);
      navigate(from || '/dashboard', { replace: true });
    } catch (error) {
      setFormError(error?.message || 'That code didn’t work. Try again.');
      setCode('');
    } finally {
      setIsLoading(false);
    }
  };

  const sendNewCode = async () => {
    setFormError('');
    try {
      const { message } = await resendLoginCode(challenge.challenge);
      setNotice(message);
    } catch (error) {
      setFormError(error?.message || 'Unable to send a new code right now');
    }
  };

  const switchAccount = () => {
    forgetRememberedUser();
    setRemembered(null);
    setCredentials({ email: '', password: '' });
  };

  const destination = from && DESTINATIONS[from.split(/[?#]/)[0]];
  const prefilled = Boolean(credentials.email);

  if (challenge) {
    return (
      <AuthLayout
        panel={<LoginPanel />}
        title="Check your email."
        description={`We sent a 6-digit code to ${challenge.email}.`}
        footer={<Link as="button" type="button" onClick={() => { setChallenge(null); setCode(''); setFormError(''); setNotice(''); }} color="fg" fontWeight="600" textDecoration="underline">Back</Link>}
      >
        <form onSubmit={submitCode}>
          <VStack spacing={4} align="stretch">
            {formError && (
              <Alert status="error" borderRadius="control" fontSize="sm">
                <AlertDescription>{formError}</AlertDescription>
              </Alert>
            )}
            {notice && <Text fontSize="sm" color="fg.muted">{notice}</Text>}
            <FormControl isRequired>
              <FormLabel>Code</FormLabel>
              <Input
                name="code"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                letterSpacing="0.4em"
                fontSize="xl"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                autoFocus
              />
            </FormControl>
            <Button type="submit" isLoading={isLoading} isDisabled={code.length !== 6} w="100%" mt={2}>Log in</Button>
            <Link as="button" type="button" onClick={sendNewCode} fontSize="sm" color="fg.muted" _hover={{ color: 'fg' }}>
              Send a new code
            </Link>
          </VStack>
        </form>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      panel={<LoginPanel />}
      title={remembered?.name ? `Welcome back, ${remembered.name}.` : 'Welcome back.'}
      description={
        expired
          ? `Your session ended. Log in again to continue to ${destination || 'where you were'}.`
          : from
            ? `Log in to continue to ${destination || 'where you were'}.`
            : 'Today’s verdict is waiting. Log in to see it.'
      }
      footer={<>New to NutriFlow? <Link as={RouterLink} to="/register" color="fg" fontWeight="600" textDecoration="underline">Create an account</Link></>}
    >
      <GoogleButton to={from || '/dashboard'} />
      <form onSubmit={handleSubmit}>
        <VStack spacing={4} align="stretch">
          {formError && (
            <Alert status="error" borderRadius="control" fontSize="sm">
              <AlertDescription>{formError}</AlertDescription>
            </Alert>
          )}
          <FormControl isRequired>
            <FormLabel>Email</FormLabel>
            <Input type="email" name="email" autoComplete="email" value={credentials.email} onChange={handleChange} autoFocus={!prefilled} />
          </FormControl>
          <FormControl isRequired>
            <Flex justify="space-between" align="baseline">
              <FormLabel>Password</FormLabel>
              <Link as={RouterLink} to="/forgot-password" fontSize="sm" color="fg.muted" _hover={{ color: 'fg' }}>
                Forgot password?
              </Link>
            </Flex>
            <PasswordInput name="password" autoComplete="current-password" value={credentials.password} onChange={handleChange} autoFocus={prefilled} />
          </FormControl>
          <Button type="submit" isLoading={isLoading} w="100%" mt={2}>Log in</Button>
          {remembered && (
            <Text fontSize="sm" color="fg.muted" textAlign="center">
              Not {remembered.name || remembered.email}?{' '}
              <Link as="button" type="button" onClick={switchAccount} color="fg" fontWeight="600" textDecoration="underline">
                Use another account
              </Link>
            </Text>
          )}
        </VStack>
      </form>
    </AuthLayout>
  );
}

export default Login;
