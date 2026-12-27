Pod::Spec.new do |s|
  s.name = 'T4LocalVoice'
  s.version = '1.0.0'
  s.summary = 'Private iPhone audio for the local voice experiment.'
  s.description = 'Establishes an authenticated TLS channel before enabling live audio.'
  s.author = 'T4 Mobile'
  s.homepage = 'https://github.com/barmatr/t3code'
  s.platform = :ios, '18.0'
  s.source = { :path => '.' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '*.{swift,h,m}'
  s.public_header_files = 'VoicePairingCode.h'
end
